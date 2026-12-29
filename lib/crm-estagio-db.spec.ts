import {moverEstagioInbox} from './crm-estagio-db';
import {transacaoCRM} from './crm-etiquetas';
jest.mock('./crm-etiquetas',()=>({transacaoCRM:jest.fn()}));
const operador={username:'colega',role:'operator' as const};
beforeEach(()=>jest.resetAllMocks());
test('moves the original stage transactionally, only cancels unsent cadence work, leaves consent and pause untouched',async()=>{
 const query=jest.fn().mockResolvedValueOnce({rows:[{estagio:'lead_frio'}]}).mockResolvedValue({rows:[]});
 (transacaoCRM as jest.Mock).mockImplementation(fn=>fn({query}));
 expect(await moverEstagioInbox(operador,1,'lead_morno')).toEqual({alterado:true});
 expect(query.mock.calls[1][0]).toContain('f.enviado_em IS NULL');
 expect(query.mock.calls[1][0]).toContain("f.status IN ('pendente','aguardando_aprovacao')");
 expect(query.mock.calls[3]).toEqual([expect.stringContaining('UPDATE remarketing_contatos SET estagio'),[1,'lead_morno']]);
 expect(query.mock.calls[3][0]).not.toMatch(/consentimento|automacao_pausada/);
 expect(query.mock.calls[4][1]).toContain('colega');
 expect(query.mock.calls.every(call=>!call[0].includes('INSERT INTO remarketing_fila'))).toBe(true);
});
test('same stage does not reset cadence; invalid stages never transact',async()=>{
 const query=jest.fn().mockResolvedValueOnce({rows:[{estagio:'lead_morno'}]});
 (transacaoCRM as jest.Mock).mockImplementation(fn=>fn({query}));
 expect(await moverEstagioInbox(operador,1,'lead_morno')).toEqual({alterado:false});
 expect(query).toHaveBeenCalledTimes(1);
 await expect(moverEstagioInbox(operador,1,'inventado' as any)).rejects.toThrow('Etapa ou contato inválido');
 expect(transacaoCRM).toHaveBeenCalledTimes(1);
});
