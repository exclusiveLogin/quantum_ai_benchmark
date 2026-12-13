import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

const root = document.getElementById('root')
if (root) {
  root.classList.add('app-root')
  createRoot(root).render(<App />)
}
