import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import './styles/global.css';
import './styles/layout.css';
import './styles/layout-mobile.css';
import './styles/components.css';
import './styles/components-extra.css';
import './styles/pages.css';
import './styles/pages-charts.css';
import './styles/feature-pages.css';
import './styles/feature-insights.css';
import { App } from './App';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root mount element #root not found.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>
);
