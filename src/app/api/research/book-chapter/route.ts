import { listRoute, createRoute, bulkDeleteRoute } from '@/lib/research/chapter-http'
export const GET = listRoute()
export const POST = createRoute
export const DELETE = bulkDeleteRoute
