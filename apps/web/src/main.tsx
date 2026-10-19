import '@fontsource-variable/nunito'
import './styles/tokens.css'
import './styles/base.css'

import { createRouter, defaultStringifySearch, RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { routeTree } from './routeTree.gen'

const router = createRouter({
  routeTree,
  // Commas are fine in a link, so filter lists read "category=roads,bridges", not "%2C".
  stringifySearch: (search) => defaultStringifySearch(search).replace(/%2C/gi, ','),
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
