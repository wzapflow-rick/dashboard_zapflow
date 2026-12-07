import { NextResponse } from 'next/server';
import { createRating, getRatingOrderOptions } from '@/app/actions/ratings';

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const options = await getRatingOrderOptions(Number(searchParams.get('empresa_id')), Number(searchParams.get('pedido_id')));
        if (!options) return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });
        return NextResponse.json(options, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        console.error('Rating options error:', error);
        return NextResponse.json({ error: 'Não foi possível consultar o pedido.' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const body = await request.json();
        
        if (!body?.pedido_id || !body?.empresa_id) {
            return NextResponse.json({ error: 'Dados obrigatórios faltando' }, { status: 400 });
        }

        const result = await createRating(body);
        
        if (result.success) {
            return NextResponse.json({ success: true, data: result.data });
        } else {
            const status = result.code === 'already_rated' ? 409 : result.code === 'save_failed' ? 500 : 400;
            return NextResponse.json({ error: result.error, code: result.code }, { status });
        }
    } catch (error) {
        console.error('Rating API Error:', error);
        return NextResponse.json({ error: 'Erro interno' }, { status: 500 });
    }
}
