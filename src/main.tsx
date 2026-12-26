import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { TreeProvider } from '@/data/tree-context'
import { WelcomePage } from '@/routes/welcome'
import './index.css'

const root = createRootRoute({
  component: () => (
    <TreeProvider>
      <Outlet />
    </TreeProvider>
  ),
  notFoundComponent: () => <Navigate to="/" replace />,
})
const welcome = createRoute({ getParentRoute: () => root, path: '/', component: WelcomePage })
const tree = createRoute({
  getParentRoute: () => root,
  path: '/tree',
  // Without the center, the person chosen at import is used.
  validateSearch: (s: Record<string, unknown>): { center?: string; view?: 'tree' } => ({
    center: typeof s.center === 'string' ? s.center : undefined,
    view: s.view === 'tree' ? 'tree' : undefined,
  }),
  // Loaded when a tree is opened, so the first page stays light
  component: lazyRouteComponent(() => import('@/routes/tree'), 'TreePage'),
})
// The chart lives in the parent route, so it keeps its position while people open and close.
const person = createRoute({ getParentRoute: () => tree, path: '$personId' })

const router = createRouter({ routeTree: root.addChildren([welcome, tree.addChildren([person])]) })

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
