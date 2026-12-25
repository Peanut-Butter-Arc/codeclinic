import { getAdaptionStatus } from '@/lib/adaption/client';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const status = getAdaptionStatus();
  return Response.json(status, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
