import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';

// The server's head tags describe this page until the app starts. From here each page's <Seo> owns
// them, and leaving both would double them. Server JSON-LD stays: the app does not repeat it.
document.querySelectorAll('[data-ssr]').forEach((tag) => tag.remove());

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
