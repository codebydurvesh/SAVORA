import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Liveness probe - deliberately does not touch the database. */
export async function GET() {
  return NextResponse.json({
    success: true,
    message: 'SAVORA API is running',
    timestamp: new Date().toISOString(),
  });
}
