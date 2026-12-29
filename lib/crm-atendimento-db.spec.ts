import { accessKey,carregarAtendimento,listarResponsaveis,registrarMetaAtendimento } from './crm-atendimento-db';
import { pg } from '@/lib/postgres';
import { transacaoCRM } from '@/lib/crm-etiquetas';
import { ASSIGN_EVENT, RETURN_EVENT } from './crm-atendimento';
jest.mock('@/lib/postgres',()=>({pg:{raw:jest.fn()}}));
jest.mock('@/lib/crm-etiquetas',()=>({transacaoCRM:jest.fn()}));
const admin={role:'admin' as const,username:'admin-teste'};
const operator={role:'operator' as const,username:'colega'};
beforeEach(()=>jest.resetAllMocks());
test('team only reads active usernames, never password hashes',async()=>{
 (pg.raw as jest.Mock).mockResolvedValueOnce([{ok:true}]).mockResolvedValueOnce([{username:'colega'}]);
 expect(await listarResponsaveis(admin)).toEqual([{key:'admin',nome:'Administrador'},{key:'operator:colega',nome:'colega'}]);
 expect((pg.raw as jest.Mock).mock.calls[1][0]).toMatch(/WHERE active=true/);
 expect((pg.raw as jest.Mock).mock.calls[1][0]).not.toContain('password_hash');
 expect(accessKey(operator)).toBe('operator:colega');
});
test('team loads without schema before first colleague account',async()=>{
 (pg.raw as jest.Mock).mockResolvedValueOnce([{ok:false}]);
 expect(await listarResponsaveis(admin)).toEqual([{key:'admin',nome:'Administrador'}]);
});
test('metadata merges separate field histories and clears completed reminders',async()=>{
 (pg.raw as jest.Mock).mockResolvedValueOnce([{contato_id:1,tipo:ASSIGN_EVENT,dados:{responsavel:{key:'admin',nome:'Administrador'}}},{contato_id:1,tipo:RETURN_EVENT,dados:{retorno:null}}]);
 expect((await carregarAtendimento()).get(1)).toEqual({responsavel:{key:'admin',nome:'Administrador'},retorno:null});
 expect((pg.raw as jest.Mock).mock.calls[0][0]).toMatch(/DISTINCT ON \(contato_id,tipo\)/);
});
test('writes only internal event with actor, no message send and rejects missing lead',async()=>{
 const query=jest.fn().mockResolvedValueOnce({rows:[{id:12}]}).mockResolvedValueOnce({rows:[]});
 (transacaoCRM as jest.Mock).mockImplementation(fn=>fn({query}));
 await registrarMetaAtendimento(operator,12,RETURN_EVENT,{retorno:{em:'2027-01-02T12:00:00Z',nota:'Demo'}});
 expect(query.mock.calls[1][0]).toMatch(/INSERT INTO remarketing_interacoes.*'interna'/);
 expect(query.mock.calls[1][1]).toEqual([12,RETURN_EVENT,JSON.stringify({retorno:{em:'2027-01-02T12:00:00Z',nota:'Demo'}}),'colega']);
 query.mockReset().mockResolvedValueOnce({rows:[]});
 await expect(registrarMetaAtendimento(operator,12,ASSIGN_EVENT,{responsavel:null})).rejects.toThrow('Lead não encontrado');
 expect(query).toHaveBeenCalledTimes(1);
});
