import { detailRoute, editRoute, deleteRoute } from '@/lib/research/journal-http'
export const GET = detailRoute(true)
export const PATCH = editRoute(true)
export const DELETE = deleteRoute
