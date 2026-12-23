import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { getThemeController } from './theme/themePreference.js';
import './styles.css';
import './styles/design-tokens.css';
import './styles/shared-ui.css';
getThemeController();
createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
