import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import './styles/app.css'
import App from './App.tsx'
const qc=new QueryClient({defaultOptions:{queries:{staleTime:5*60*1000,retry:1}}})
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={qc}><App/></QueryClientProvider></StrictMode>)
