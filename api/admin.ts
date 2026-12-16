import { handleAdminRequest } from '../server/admin/handler.ts'

// Vercel Node.js Web API. Один обработчик; вся авторизация находится на сервере.
export const GET = handleAdminRequest
export const POST = handleAdminRequest
export const PUT = handleAdminRequest
export const PATCH = handleAdminRequest
export const DELETE = handleAdminRequest
