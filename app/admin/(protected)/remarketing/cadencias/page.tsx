import { CadenciasEditor } from '@/components/admin/funil/cadencias-editor';
export default function CadenciasPage() {
  return <div className="space-y-4"><div><h2 className="text-xl text-white font-semibold">Automações de status</h2><p className="text-sm text-slate-400 mt-1">As cadências já existentes de lead, teste e cliente continuam funcionando. Configure automações personalizadas diretamente nas etiquetas.</p></div><CadenciasEditor/></div>;
}
