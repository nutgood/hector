import '@fontsource-variable/inter';
import './index.css';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { router } from './router';
import { startThemeSync } from './theme';

startThemeSync();

const root = document.getElementById('root');
if (root === null) {
  throw new Error('missing #root');
}

createRoot(root).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
