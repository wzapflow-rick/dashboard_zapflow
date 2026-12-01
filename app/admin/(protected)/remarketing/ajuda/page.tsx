'use client';

import { useState } from 'react';
import { 
  HelpCircle,
  Settings,
  Tag,
  Target,
  MessageSquare,
  Users,
  Play,
  ListTodo,
  History,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  CheckCircle,
  ArrowRight,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface AccordionItemProps {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
}

function AccordionItem({ title, icon, children, defaultOpen = false }: AccordionItemProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  
  return (
    <div className="border border-[#27272a] rounded-xl overflow-hidden">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center gap-3 p-4 bg-[#111113] hover:bg-[#18181b] transition-colors text-left"
      >
        <span className="text-orange-400">{icon}</span>
        <span className="flex-1 font-medium text-white">{title}</span>
        {isOpen ? (
          <ChevronDown className="size-5 text-slate-400" />
        ) : (
          <ChevronRight className="size-5 text-slate-400" />
        )}
      </button>
      {isOpen && (
        <div className="p-4 bg-[#09090b] border-t border-[#27272a]">
          {children}
        </div>
      )}
    </div>
  );
}

function StepNumber({ num }: { num: number }) {
  return (
    <span className="inline-flex items-center justify-center size-6 rounded-full bg-orange-500 text-white text-sm font-bold mr-2">
      {num}
    </span>
  );
}

export default function AjudaPage() {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <div className="p-3 rounded-xl bg-gradient-to-br from-orange-500/20 to-orange-600/10 border border-orange-500/20">
          <HelpCircle className="size-6 text-orange-400" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-white">Central de Ajuda</h1>
          <p className="text-slate-400">Guia rápido para organizar seus contatos e acompanhar conversas.</p>
        </div>
      </div>

      <div className="bg-gradient-to-r from-orange-500/10 to-orange-600/5 border border-orange-500/20 rounded-xl p-6">
        <h2 className="text-lg font-semibold text-white mb-3">Como funciona o CRM</h2>
        <p className="text-slate-300 leading-relaxed">
          Registre quem demonstrou interesse, anote o contexto da conversa e acompanhe o próximo passo.
          As mensagens para leads ficam na caixa de aprovação para você revisar antes do envio.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="px-3 py-1.5 bg-blue-500/20 text-blue-400 rounded-lg">Contatos</span>
          <ArrowRight className="size-4 text-slate-500" />
          <span className="px-3 py-1.5 bg-purple-500/20 text-purple-400 rounded-lg">Funil</span>
          <ArrowRight className="size-4 text-slate-500" />
          <span className="px-3 py-1.5 bg-yellow-500/20 text-yellow-400 rounded-lg">Revisão</span>
          <ArrowRight className="size-4 text-slate-500" />
          <span className="px-3 py-1.5 bg-green-500/20 text-green-400 rounded-lg">Acompanhamento</span>
        </div>
      </div>

      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="size-5 text-amber-400 mt-0.5 shrink-0" />
          <div className="space-y-2 text-sm text-slate-300">
            <p className="font-semibold text-white">Antes de cadastrar números</p>
            <p>
              Importar ou adicionar um contato não significa que ele autorizou mensagens automáticas.
              O CRM identifica contatos sem consentimento e bloqueia os envios automáticos até que a
              autorização seja registrada. Registre consentimento somente quando a pessoa realmente
              concordar em receber esse acompanhamento.
            </p>
            <p>Se alguém pedir para parar, o sistema registra o descadastro e bloqueia novas mensagens comerciais.</p>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-white">Comece por aqui</h2>

        <AccordionItem title="1. Cadastre apenas contatos que fazem sentido acompanhar" icon={<Users className="size-5" />} defaultOpen>
          <ol className="space-y-3 text-slate-300">
            <li><StepNumber num={1} />Abra <strong className="text-white">Remarketing &gt; Contatos</strong>.</li>
            <li><StepNumber num={2} />Adicione o telefone com DDD ou importe o contato da Evolution.</li>
            <li><StepNumber num={3} />Confira o nome e registre uma etiqueta ou categoria se isso ajudar a lembrar o contexto.</li>
            <li><StepNumber num={4} />Use o histórico para anotar de onde veio o contato e o que vocês conversaram.</li>
          </ol>
          <p className="mt-4 text-sm text-slate-400">
            A importação só cadastra o contato. Ela não deve ser usada como autorização para iniciar mensagens automáticas.
          </p>
        </AccordionItem>

        <AccordionItem title="2. Mantenha o funil simples" icon={<Target className="size-5" />}>
          <p className="text-slate-300 mb-3">No quadro do funil, mova cada oportunidade conforme a conversa:</p>
          <ul className="space-y-2 text-slate-300">
            <li><strong className="text-orange-300">Lead quente:</strong> pediu demonstração, preço ou próximo passo.</li>
            <li><strong className="text-amber-300">Lead morno:</strong> demonstrou interesse, mas ainda está avaliando.</li>
            <li><strong className="text-sky-300">Lead frio:</strong> não está pronto agora; só mantenha se houver motivo para retomar.</li>
            <li><strong className="text-indigo-300">Trial e cliente:</strong> o sistema acompanha esses estágios pelas informações da assinatura.</li>
            <li><strong className="text-slate-300">Perdido:</strong> encerre o acompanhamento quando a oportunidade não fizer mais sentido.</li>
          </ul>
          <p className="mt-4 text-sm text-slate-400">
            Se a pessoa responder, o sistema pausa a automação para você conversar. Retome-a apenas quando fizer sentido.
          </p>
        </AccordionItem>

        <AccordionItem title="3. Revise antes de enviar" icon={<MessageSquare className="size-5" />}>
          <ol className="space-y-3 text-slate-300">
            <li><StepNumber num={1} />Abra a <strong className="text-white">Caixa de Aprovação</strong>.</li>
            <li><StepNumber num={2} />Leia a mensagem e confira se ela combina com a conversa real.</li>
            <li><StepNumber num={3} />Aprove para entrar na fila de envio ou descarte se estiver fora de contexto.</li>
          </ol>
          <p className="mt-4 text-sm text-slate-400">
            Os acompanhamentos de leads passam por aprovação manual. Trial e cliente podem seguir as cadências automáticas configuradas.
          </p>
        </AccordionItem>

        <AccordionItem title="4. Ajuste mensagens e cadências com cuidado" icon={<Settings className="size-5" />}>
          <ul className="space-y-3 text-slate-300">
            <li><strong className="text-white">Mensagens:</strong> personalize os textos em <strong>Mensagens</strong>. Use o nome apenas quando estiver correto e evite prometer preço, prazo ou condição que não esteja vigente.</li>
            <li><strong className="text-white">Cadências:</strong> em <strong>Cadências</strong>, defina quando cada etapa pode gerar um acompanhamento. Faça mudanças pequenas e revise a caixa antes do envio.</li>
            <li><strong className="text-white">Configurações:</strong> confira a instância ZapFlow, a janela de envio e os dias permitidos antes de ativar os envios.</li>
            <li><strong className="text-white">Categorias:</strong> servem para organizar/segmentar contatos; o fluxo atual de follow-up é controlado pelo funil e pelas cadências.</li>
          </ul>
        </AccordionItem>

        <AccordionItem title="5. Acompanhe respostas, fila e histórico" icon={<History className="size-5" />}>
          <div className="space-y-3 text-slate-300">
            <p><strong className="text-white">Funil:</strong> veja etapa, próxima ação e situação da automação de cada contato.</p>
            <p><strong className="text-white">Caixa de Aprovação:</strong> revise mensagens de leads antes do envio.</p>
            <p><strong className="text-white">Fila:</strong> confira mensagens pendentes, agendadas ou com erro.</p>
            <p><strong className="text-white">Histórico:</strong> confira mensagens, respostas, mudanças de etapa e descadastros.</p>
          </div>
        </AccordionItem>
      </div>

      <div className="bg-green-500/10 border border-green-500/20 rounded-xl p-6">
        <div className="flex items-center gap-3 mb-4">
          <CheckCircle className="size-5 text-green-400" />
          <h2 className="text-lg font-semibold text-white">Boas práticas para começar</h2>
        </div>
        <ul className="space-y-2 text-slate-300">
          <li>Comece com poucos contatos e confira cada mensagem na caixa de aprovação.</li>
          <li>Personalize o acompanhamento com o assunto que a pessoa realmente comentou.</li>
          <li>Evite repetir a mesma mensagem ou insistir quando não houver resposta.</li>
          <li>Use o histórico para lembrar o próximo passo combinado com cada pessoa.</li>
          <li>Respeite imediatamente qualquer pedido para não receber novas mensagens.</li>
        </ul>
      </div>
    </div>
  );
}
