/** @jest-environment node */
import {getEtiquetasInbox,alterarEstagioInbox,aplicarEtiquetaInbox} from './crm-inbox';
import {requireCrmAccess} from '@/lib/crm-operator-session';
import {getMensagens} from '@/app/actions/remarketing';
import {getRegrasEtiqueta} from '@/app/actions/crm';
import {pg} from '@/lib/postgres';
import {aplicarEtiquetaCRM} from '@/lib/crm-etiquetas';
import {moverEstagioInbox} from '@/lib/crm-estagio-db';
jest.mock('@/lib/crm-operator-session',()=>({requireCrmAccess:jest.fn()}));
jest.mock('@/lib/postgres',()=>({pg:{raw:jest.fn()}}));
jest.mock('@/app/actions/remarketing',()=>({getMensagens:jest.fn()}));
jest.mock('@/app/actions/crm',()=>({getRegrasEtiqueta:jest.fn()}));
jest.mock('@/lib/crm-etiquetas',()=>({aplicarEtiquetaCRM:jest.fn(),cancelarEnviosEtiqueta:jest.fn(),transacaoCRM:jest.fn()}));
jest.mock('@/lib/crm-interacoes',()=>({concluirAtendimentoContato:jest.fn()}));
jest.mock('@/lib/crm-estagio-db',()=>({moverEstagioInbox:jest.fn()}));
jest.mock('@/lib/crm-atendimento-db',()=>({accessKey:jest.fn(),listarResponsaveis:jest.fn(),carregarAtendimento:jest.fn(),registrarMetaAtendimento:jest.fn()}));
const tags=[{id:3,nome:'Etiqueta existente',cor:'#123456',ativo:true,ordem:0,descricao:null},{id:4,nome:'Inativa',cor:'#ffffff',ativo:false,ordem:1,descricao:null}];
beforeEach(()=>{jest.resetAllMocks();(requireCrmAccess as jest.Mock).mockResolvedValue({role:'admin',username:'admin'});});
test('admin existing tags survive failed ancillary reads',async()=>{
 (pg.raw as jest.Mock).mockResolvedValue(tags);(getMensagens as jest.Mock).mockRejectedValue(new Error('templates unavailable'));(getRegrasEtiqueta as jest.Mock).mockResolvedValue({success:false});
 expect(await getEtiquetasInbox()).toMatchObject({success:true,etiquetas:tags,rulesAvailable:false,templatesAvailable:false});
});
test('operator sees same existing tags, missing rules schema is known empty',async()=>{
 (requireCrmAccess as jest.Mock).mockResolvedValue({role:'operator',username:'colega'});(pg.raw as jest.Mock).mockResolvedValueOnce(tags).mockResolvedValueOnce([{ok:false}]);
 expect(await getEtiquetasInbox()).toMatchObject({success:true,etiquetas:tags,regras:[],rulesAvailable:true});
 expect(getMensagens).not.toHaveBeenCalled();
});
test('primary failure is reported explicitly, not fake empty success',async()=>{
 (pg.raw as jest.Mock).mockRejectedValue(new Error('DB unavailable'));(getMensagens as jest.Mock).mockResolvedValue({success:true});(getRegrasEtiqueta as jest.Mock).mockResolvedValue({success:true});
 expect(await getEtiquetasInbox()).toMatchObject({success:false,error:expect.stringContaining('carregar as etiquetas')});
});
test('stage and automated tag require explicit confirmation and CRM access',async()=>{
 (moverEstagioInbox as jest.Mock).mockResolvedValue({alterado:true});(aplicarEtiquetaCRM as jest.Mock).mockResolvedValue({agendados:0});
 expect(await alterarEstagioInbox(1,'lead_morno',false)).toMatchObject({success:false});
 expect(moverEstagioInbox).not.toHaveBeenCalled();
 expect(await alterarEstagioInbox(1,'lead_morno',true)).toMatchObject({success:true});
 await aplicarEtiquetaInbox(1,3);expect(aplicarEtiquetaCRM).toHaveBeenCalledWith(1,3,false);
 await aplicarEtiquetaInbox(1,3,true);expect(aplicarEtiquetaCRM).toHaveBeenCalledWith(1,3,true);
 (requireCrmAccess as jest.Mock).mockRejectedValue(new Error('Não autorizado'));
 await expect(getEtiquetasInbox()).rejects.toThrow('Não autorizado');
});
