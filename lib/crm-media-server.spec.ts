/** @jest-environment node */
import {validarMidiaCrm,payloadMidiaCrm} from './crm-media-server';
import {removerRodapeOptOut,detectarOptOut,motivoBloqueioEnvio} from './crm-consentimento';
jest.mock('@/lib/postgres',()=>({pg:{raw:jest.fn()}}));
const png=Buffer.from('89504e470d0a1a0a','hex').toString('base64');
test('only approved formats and real file signatures, never URL or arbitrary data',()=>{
 expect(validarMidiaCrm({mime:'image/png',nome:'../foto.png',base64:png})).toMatchObject({kind:'Imagem',mime:'image/png'});
 for(const x of [{mime:'image/svg+xml',nome:'mal.svg',base64:png},{mime:'image/png',nome:'foto.png',base64:'https://invalid.example/a.png'},{mime:'video/mp4',nome:'fake.mp4',base64:png},{mime:'image/png',nome:'foto.png',base64:'A'.repeat(4194308)}])expect(()=>validarMidiaCrm(x)).toThrow();
});
test('strips only the former footer; commands and suppression continue',()=>{
 expect(removerRodapeOptOut('Olá\n\nResponda SAIR para não receber mais mensagens.\n\nResponda SAIR para não receber mais mensagens.')).toBe('Olá');
 expect(removerRodapeOptOut('A palavra SAIR pode ser usada.')).toBe('A palavra SAIR pode ser usada.');
 expect(detectarOptOut('sair')).toBe('SAIR');
 expect(motivoBloqueioEnvio({ativo:true,consentimento_status:'revogado'})).toBe('opt_out');
});
