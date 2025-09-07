import React from 'react';
import { Link, useLocation } from 'react-router-dom';

const Navigation = () => {
  const location = useLocation();

  const isActive = (path) => {
    return location.pathname === path ? 'nav-link active' : 'nav-link';
  };

  return (
    <nav className="navigation">
      <div className="nav-container">
        <Link to="/" className="nav-brand">
          🏥 의약품 재고관리
        </Link>
        
        <ul className="nav-links">
          <li>
            <Link to="/" className={isActive('/')}>
              홈
            </Link>
          </li>
          <li>
            <Link to="/inbound" className={isActive('/inbound')}>
              📦 입고
            </Link>
          </li>
          <li>
            <Link to="/outbound" className={isActive('/outbound')}>
              📤 출고
            </Link>
          </li>
          <li>
            <Link to="/inventory" className={isActive('/inventory')}>
              📊 재고현황
            </Link>
          </li>
          <li>
            <Link to="/alerts" className={isActive('/alerts')}>
              ⚠️ 알림
            </Link>
          </li>
          <li>
            <Link to="/logs" className={isActive('/logs')}>
              📋 이력
            </Link>
          </li>
        </ul>
      </div>
    </nav>
  );
};

export default Navigation;
