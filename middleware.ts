import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { resolveDashboardSession } from './lib/dashboard-session'
import { canAccessDashboardInsights, isDashboardInsightsPath } from './lib/insights-access'

const protectedRoutes = ['/dashboard']
const authRoutes = ['/login', '/signup', '/register']

const adminOnlyRoutes = ['/dashboard/users', '/dashboard/settings', '/dashboard/subscription', '/dashboard/testes']

const roleRoutes = {
    admin: ['/dashboard'],
    gerente: ['/dashboard', '/dashboard/menu', '/dashboard/expedition', '/dashboard/mesas', '/dashboard/customers', '/dashboard/ratings', '/dashboard/acertos', '/dashboard/reports'],
    atendente: ['/dashboard/expedition', '/dashboard/mesas', '/dashboard/customers'],
    cozinheiro: ['/dashboard/expedition']
}

export async function middleware(req: NextRequest) {
    const path = req.nextUrl.pathname
    
    // Rotas que nao precisam de verificacao de sessao
    if (path.startsWith('/ativar')) {
        return NextResponse.next()
    }
    
    const isProtectedRoute = protectedRoutes.some(route => path === route || path.startsWith(`${route}/`))
    const isAuthRoute = authRoutes.some(route => path === route || path.startsWith(`${route}/`)) || path === '/'
    const isOnboarding = path === '/onboarding' || path.startsWith('/onboarding/')
    if (!isProtectedRoute && !isAuthRoute && !isOnboarding) return NextResponse.next()

    let session: Awaited<ReturnType<typeof resolveDashboardSession>>
    try {
        session = await resolveDashboardSession(req.cookies.get('session')?.value)
    } catch {
        if (!isProtectedRoute && !isOnboarding) return NextResponse.next()
        return new NextResponse('Não foi possível verificar a sessão. Tente novamente em instantes.', {
            status: 503, headers: { 'Cache-Control': 'no-store' },
        })
    }

    // 1. Se não logado e tentar acessar rota protegida -> login
    if ((isProtectedRoute || isOnboarding) && !session) {
        const loginUrl = new URL('/login', req.nextUrl)
        loginUrl.searchParams.set('from', path)
        return NextResponse.redirect(loginUrl)
    }

    // 2. Se logado e tentar acessar login/register/raiz -> dashboard ou onboarding
    if (isAuthRoute && session) {
        // Se onboarded for explicitamente false, vai pro onboarding
        if (session.onboarded === false) {
            return NextResponse.redirect(new URL('/onboarding', req.nextUrl))
        }
        // Caso contrario (true ou undefined), vai pro dashboard
        const allowedRoutes = roleRoutes[session.role as keyof typeof roleRoutes] || ['/dashboard/expedition'];
        const redirectTo = allowedRoutes[0] || '/dashboard/expedition';
        return NextResponse.redirect(new URL(redirectTo, req.nextUrl))
    }

    // 3. Se logado mas NÃO onboarded -> obriga onboarding (exceto se já estiver lá)
    if (session && !session.onboarded && !path.startsWith('/onboarding')) {
        // Rotas que não precisam de onboarding
        const publicRoutes = ['/api', '/_next', '/favicon.ico']
        const isPublic = publicRoutes.some(route => path.startsWith(route))
        
        if (!isPublic && isProtectedRoute) {
            return NextResponse.redirect(new URL('/onboarding', req.nextUrl))
        }
    }

    // 4. Bloqueio por inadimplencia
    // A tela de bloqueio e renderizada pelo layout do dashboard (app/dashboard/layout.tsx),
    // que faz uma checagem FRESCA no banco a cada requisicao. Isso garante que o bloqueio
    // valha imediatamente, inclusive para usuarios que ja estavam logados quando o cron
    // marcou a empresa (o JWT da sessao pode estar desatualizado). Por isso nao fazemos
    // mais o redirect aqui — a fonte unica de verdade e o layout.

    // Inteligência usa a mesma política do menu e das consultas do servidor.
    if (isDashboardInsightsPath(path)) {
        if (session?.empresaId && canAccessDashboardInsights(session.role)) return NextResponse.next()
        return NextResponse.redirect(new URL('/dashboard/expedition', req.nextUrl))
    }

    // 5. Controle de permissões por Role
    if (isProtectedRoute && session && session.role !== 'admin') {
        const allowed = roleRoutes[session.role as keyof typeof roleRoutes] || []
        
        // Verifica se a rota atual é restrita a admin
        const isAdminRoute = adminOnlyRoutes.some(route => path.startsWith(route));
        if (isAdminRoute) {
            const fallback = allowed.length > 0 ? allowed[0] : '/dashboard/expedition';
            return NextResponse.redirect(new URL(fallback, req.nextUrl))
        }

        // Verifica se a rota está na lista de permissões do role
        const isAllowedRoute = allowed.some(route => path === route || path === `${route}/`
            || (route !== '/dashboard' && path.startsWith(`${route}/`)));
        const isDashboardHome = path === '/dashboard' || path === '/dashboard/';
        
        // Se for cozinheiro ou atendente e tentar acessar a home do dashboard, manda direto pra expedição
        if ((session.role === 'cozinheiro' || session.role === 'atendente') && isDashboardHome) {
            return NextResponse.redirect(new URL('/dashboard/expedition', req.nextUrl))
        }

        if (!isAllowedRoute) {
            // Redireciona para a primeira rota permitida do role
            const fallback = allowed.length > 0 ? allowed[0] : '/dashboard/expedition';
            return NextResponse.redirect(new URL(fallback, req.nextUrl))
        }
    }

    return NextResponse.next()
}

export const config = {
    runtime: 'nodejs',
    matcher: ['/((?!api|_next/static|_next/image|.*\\.png$).*)'],
}
