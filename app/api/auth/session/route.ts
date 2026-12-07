import { NextResponse } from 'next/server';
import { getMe } from '@/lib/session-server';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET() {
    try {
        const user = await getMe();
        if (!user) return NextResponse.json(null, { status: 401, headers });
        const { userId, empresaId, role, source } = user;
        return NextResponse.json({ userId, empresaId, role, source }, { headers });
    } catch {
        return NextResponse.json(null, { status: 503, headers });
    }
}
