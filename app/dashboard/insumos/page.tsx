import InsumosManagement from '@/components/insumos/insumos-management';
import { getMe } from '@/lib/session-server';
import { pg } from '@/lib/postgres';
import { isControleEstoqueAtivo, type EmpresaEstoqueRow } from '@/lib/types/domain';

export default async function InsumosPage() {
    let automationEnabled: boolean | null = null;
    try {
        const user = await getMe();
        if (user?.role === 'admin' && user.empresaId) {
            const [store] = await pg.raw<EmpresaEstoqueRow>(
                'SELECT controle_estoque FROM empresas WHERE id = $1', [user.empresaId],
            );
            if (store) automationEnabled = isControleEstoqueAtivo(store);
        }
    } catch {
        // An unavailable status must not change or appear to disable the setting.
    }
    return <InsumosManagement automationEnabled={automationEnabled} />;
}
