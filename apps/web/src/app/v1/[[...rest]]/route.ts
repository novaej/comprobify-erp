import { apiNotFound } from '@/server/api';

export const dynamic = 'force-dynamic';

// Any other /v1 path or method answers as the API does, never with the app's page.
const notFound = () => apiNotFound();
export {
  notFound as DELETE,
  notFound as GET,
  notFound as PATCH,
  notFound as POST,
  notFound as PUT,
};
