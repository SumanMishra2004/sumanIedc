import { detailRoute, editRoute, deleteRoute } from '@/lib/research/journal-http'
export const GET = detailRoute()
export const PATCH = editRoute()
export const DELETE = deleteRoute
