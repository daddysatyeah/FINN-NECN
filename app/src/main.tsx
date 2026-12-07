import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './App'
import './styles.css'
import { enableControlMotion } from './control-motion'
import { startPwa } from './pwa'

const root = document.getElementById('root')
if (!root) throw new Error('FINN mount point is missing')

enableControlMotion(root)
startPwa()
createRoot(root).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
)
