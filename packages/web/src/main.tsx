import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { RulesBook } from './Rules';
import '@fontsource/germania-one';
import '@fontsource/im-fell-english-sc';
import '@fontsource/alegreya-sans/400.css';
import '@fontsource/alegreya-sans/500.css';
import '@fontsource/alegreya-sans/700.css';
import '@fontsource/alegreya-sans/800.css';
import './styles.css';

createRoot(document.getElementById('root')!).render(<StrictMode><App /><RulesBook /></StrictMode>);
