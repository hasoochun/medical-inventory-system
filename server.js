const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const app = express();
const PORT = process.env.PORT || 5000;

// 미들웨어 설정
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// 정적 파일 제공 (클라이언트 빌드 파일)
app.use(express.static(path.join(__dirname, 'client/build')));

// 데이터베이스 연결
const dbPath = path.join(__dirname, 'database/inventory.db');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('❌ 데이터베이스 연결 실패:', err.message);
    } else {
        console.log('✅ SQLite 데이터베이스 연결 성공');
    }
});

// ===== API 라우트 =====

// 1. 전체 제품 조회
app.get('/api/products', (req, res) => {
    const query = `
        SELECT 
            p.*,
            CASE 
                WHEN p.current_stock <= p.safety_stock THEN 'LOW'
                WHEN p.current_stock <= p.safety_stock * 1.5 THEN 'WARNING'
                ELSE 'NORMAL'
            END as stock_status
        FROM products p
        ORDER BY p.name
    `;
    
    db.all(query, [], (err, rows) => {
        if (err) {
            console.error('제품 조회 실패:', err.message);
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(rows);
    });
});

// 2. 바코드로 제품 조회
app.get('/api/products/:barcode', (req, res) => {
    const { barcode } = req.params;
    
    db.get('SELECT * FROM products WHERE barcode = ?', [barcode], (err, row) => {
        if (err) {
            console.error('바코드 조회 실패:', err.message);
            res.status(500).json({ error: err.message });
            return;
        }
        
        if (row) {
            res.json(row);
        } else {
            res.status(404).json({ error: '제품을 찾을 수 없습니다' });
        }
    });
});

// 3. 입고 처리
app.post('/api/inventory/in', (req, res) => {
    const { barcode, quantity, notes } = req.body;
    
    if (!barcode || !quantity || quantity <= 0) {
        return res.status(400).json({ error: '바코드와 수량을 올바르게 입력해주세요' });
    }
    
    // 트랜잭션 시작
    db.serialize(() => {
        db.run('BEGIN TRANSACTION');
        
        // 제품 확인
        db.get('SELECT * FROM products WHERE barcode = ?', [barcode], (err, product) => {
            if (err) {
                db.run('ROLLBACK');
                return res.status(500).json({ error: err.message });
            }
            
            if (!product) {
                db.run('ROLLBACK');
                return res.status(404).json({ error: '제품을 찾을 수 없습니다' });
            }
            
            const previousStock = product.current_stock;
            const newStock = previousStock + parseInt(quantity);
            
            // 재고 업데이트
            db.run(
                'UPDATE products SET current_stock = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [newStock, product.id],
                function(err) {
                    if (err) {
                        db.run('ROLLBACK');
                        return res.status(500).json({ error: err.message });
                    }
                    
                    // 입고 로그 기록
                    db.run(
                        'INSERT INTO inventory_logs (product_id, type, quantity, previous_stock, new_stock, notes) VALUES (?, ?, ?, ?, ?, ?)',
                        [product.id, 'IN', quantity, previousStock, newStock, notes || ''],
                        function(err) {
                            if (err) {
                                db.run('ROLLBACK');
                                return res.status(500).json({ error: err.message });
                            }
                            
                            // 배치 정보 추가
                            db.run(
                                'INSERT INTO batches (product_id, quantity) VALUES (?, ?)',
                                [product.id, quantity],
                                function(err) {
                                    if (err) {
                                        db.run('ROLLBACK');
                                        return res.status(500).json({ error: err.message });
                                    }
                                    
                                    db.run('COMMIT');
                                    res.json({
                                        success: true,
                                        message: '입고 처리 완료',
                                        product: product.name,
                                        previous_stock: previousStock,
                                        quantity: quantity,
                                        new_stock: newStock
                                    });
                                }
                            );
                        }
                    );
                }
            );
        });
    });
});

// 4. 출고 처리 (간단한 FIFO)
app.post('/api/inventory/out', (req, res) => {
    const { barcode, quantity, notes } = req.body;
    
    if (!barcode || !quantity || quantity <= 0) {
        return res.status(400).json({ error: '바코드와 수량을 올바르게 입력해주세요' });
    }
    
    db.serialize(() => {
        db.run('BEGIN TRANSACTION');
        
        // 제품 확인
        db.get('SELECT * FROM products WHERE barcode = ?', [barcode], (err, product) => {
            if (err) {
                db.run('ROLLBACK');
                return res.status(500).json({ error: err.message });
            }
            
            if (!product) {
                db.run('ROLLBACK');
                return res.status(404).json({ error: '제품을 찾을 수 없습니다' });
            }
            
            const previousStock = product.current_stock;
            const outQuantity = parseInt(quantity);
            
            // 재고 부족 체크
            if (previousStock < outQuantity) {
                db.run('ROLLBACK');
                return res.status(400).json({ 
                    error: '재고가 부족합니다',
                    current_stock: previousStock,
                    requested: outQuantity
                });
            }
            
            const newStock = previousStock - outQuantity;
            
            // 재고 업데이트
            db.run(
                'UPDATE products SET current_stock = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [newStock, product.id],
                function(err) {
                    if (err) {
                        db.run('ROLLBACK');
                        return res.status(500).json({ error: err.message });
                    }
                    
                    // 출고 로그 기록
                    db.run(
                        'INSERT INTO inventory_logs (product_id, type, quantity, previous_stock, new_stock, notes) VALUES (?, ?, ?, ?, ?, ?)',
                        [product.id, 'OUT', outQuantity, previousStock, newStock, notes || ''],
                        function(err) {
                            if (err) {
                                db.run('ROLLBACK');
                                return res.status(500).json({ error: err.message });
                            }
                            
                            db.run('COMMIT');
                            
                            // 안전재고 경고 체크
                            const isLowStock = newStock <= product.safety_stock;
                            
                            res.json({
                                success: true,
                                message: '출고 처리 완료',
                                product: product.name,
                                previous_stock: previousStock,
                                quantity: outQuantity,
                                new_stock: newStock,
                                low_stock_warning: isLowStock
                            });
                        }
                    );
                }
            );
        });
    });
});

// 5. 안전재고 이하 제품 조회
app.get('/api/alerts/low-stock', (req, res) => {
    const query = `
        SELECT 
            *,
            (safety_stock * 2) as recommended_order_qty,
            ROUND((current_stock * 100.0 / safety_stock), 1) as stock_ratio
        FROM products 
        WHERE current_stock <= safety_stock 
        ORDER BY stock_ratio ASC, name
    `;
    
    db.all(query, [], (err, rows) => {
        if (err) {
            console.error('저재고 조회 실패:', err.message);
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(rows);
    });
});

// 6. 입출고 이력 조회
app.get('/api/logs', (req, res) => {
    const query = `
        SELECT 
            l.*,
            p.name as product_name,
            p.barcode
        FROM inventory_logs l
        JOIN products p ON l.product_id = p.id
        ORDER BY l.created_at DESC
        LIMIT 50
    `;
    
    db.all(query, [], (err, rows) => {
        if (err) {
            console.error('로그 조회 실패:', err.message);
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(rows);
    });
});

// React 앱 제공 (프로덕션용)
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'client/build', 'index.html'));
});

// 서버 시작
app.listen(PORT, () => {
    console.log(`🚀 서버가 포트 ${PORT}에서 실행중입니다`);
    console.log(`📱 http://localhost:${PORT} 에서 접속 가능합니다`);
});

// 프로세스 종료시 데이터베이스 연결 해제
process.on('SIGINT', () => {
    console.log('\n🔄 서버 종료 중...');
    db.close((err) => {
        if (err) {
            console.error('데이터베이스 종료 실패:', err.message);
        } else {
            console.log('✅ 데이터베이스 연결 해제');
        }
        process.exit(0);
    });
});
