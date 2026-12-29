/** @jest-environment node */
import {readCrmAccess,requireCrmAccess} from './crm-operator-session';
import {readAdminSession} from './admin-session';
import {cookies} from 'next/headers';
import {decrypt} from './session';
import {pg} from './postgres';
jest.mock('./admin-session',()=>({readAdminSession:jest.fn()}));
jest.mock('next/headers',()=>({cookies:jest.fn()}));
jest.mock('./session',()=>({decrypt:jest.fn(),encrypt:jest.fn()}));
jest.mock('./postgres',()=>({pg:{raw:jest.fn()}}));
beforeEach(()=>{jest.resetAllMocks();(readAdminSession as jest.Mock).mockResolvedValue(null);(cookies as jest.Mock).mockResolvedValue({get:()=>({value:'test-token'})});});
test('valid operator requires DB account and matching version',async()=>{
 (decrypt as jest.Mock).mockResolvedValue({scope:'crm_operator',id:'test-id',version:1});
 (pg.raw as jest.Mock).mockResolvedValue([{username:'colaborador',active:true,version:1}]);
 expect(await readCrmAccess()).toEqual({username:'colaborador',role:'operator'});
 (pg.raw as jest.Mock).mockResolvedValue([{username:'colaborador',active:false,version:2}]);
 await expect(requireCrmAccess()).rejects.toThrow('Não autorizado');
});
test('different token scope and DB failure do not authorize operator',async()=>{
 (decrypt as jest.Mock).mockResolvedValue({scope:'platform_admin',id:'test-id',version:1});
 expect(await readCrmAccess()).toBeNull();expect(pg.raw).not.toHaveBeenCalled();
 (decrypt as jest.Mock).mockResolvedValue({scope:'crm_operator',id:'test-id',version:1});
 (pg.raw as jest.Mock).mockRejectedValue(new Error('db unavailable'));
 expect(await readCrmAccess()).toBeNull();
});
test('existing admin role is preserved, no operator DB reads',async()=>{
 (readAdminSession as jest.Mock).mockResolvedValue({username:'owner'});
 expect(await readCrmAccess()).toEqual({username:'owner',role:'admin'});expect(pg.raw).not.toHaveBeenCalled();
});
