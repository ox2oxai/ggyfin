import { NextResponse } from 'next/server';
import { clearStaffSessionCookie } from '../../../../lib/server-auth';

export const dynamic = 'force-dynamic';

export async function POST() {
  const res = NextResponse.json({ success: true, message: 'Signed out cleanly.' });
  return clearStaffSessionCookie(res);
}
