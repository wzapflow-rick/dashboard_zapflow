import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {CrmAttachmentButtons,CrmAttachmentPreview} from './crm-attachment';
const onFile=jest.fn(),onError=jest.fn(),onRecording=jest.fn();
beforeEach(()=>jest.clearAllMocks());
test('attachment button selects a file for review, with no external request',()=>{
 render(<CrmAttachmentButtons disabled={false} onFile={onFile} onError={onError} onRecording={onRecording}/>);
 const button=screen.getByRole('button',{name:'Anexar mídia'});
 const file=new File(['fixture'],'foto.png',{type:'image/png'});
 const input=screen.getByLabelText('Selecionar imagem, vídeo ou áudio');
 fireEvent.click(button);
 fireEvent.change(input,{target:{files:[file]}});
 expect(onFile).toHaveBeenCalledWith(file);
 expect(global.fetch).not.toHaveBeenCalled();
});
test('unsupported or oversized attachment is rejected in composer',()=>{
 render(<CrmAttachmentButtons disabled={false} onFile={onFile} onError={onError} onRecording={onRecording}/>);
 const input=screen.getByLabelText('Selecionar imagem, vídeo ou áudio');
 fireEvent.change(input,{target:{files:[new File(['fixture'],'arquivo.html',{type:'text/html'})]}});
 fireEvent.change(input,{target:{files:[new File([new Uint8Array(3*1024*1024+1)],'video.mp4',{type:'video/mp4'})]}});
 expect(onError).toHaveBeenCalledTimes(2);expect(onFile).not.toHaveBeenCalled();
});
test('preview allows removing attachment without sending',()=>{
 const onRemove=jest.fn();
 const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL;
 URL.createObjectURL=jest.fn(()=> 'blob:fixture');URL.revokeObjectURL=jest.fn();
 try{const {unmount}=render(<CrmAttachmentPreview file={new File(['fixture'],'foto.png',{type:'image/png'})} disabled={false} onRemove={onRemove}/>);
 expect(screen.getByText('foto.png')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Remover anexo'}));
 expect(onRemove).toHaveBeenCalledTimes(1);expect(global.fetch).not.toHaveBeenCalled();
 unmount();expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fixture');
 }finally{URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;}
});
test('microphone fallback does not request or send anything when unsupported',async()=>{
 render(<CrmAttachmentButtons disabled={false} onFile={onFile} onError={onError} onRecording={onRecording}/>);
 fireEvent.click(screen.getByRole('button',{name:'Gravar áudio'}));
 await waitFor(()=>expect(onError).toHaveBeenCalled());
 expect(onFile).not.toHaveBeenCalled();
});
test('microphone starts only on user click, stop prepares review and releases microphone',async()=>{
 const stopTrack=jest.fn(),getUserMedia=jest.fn(async()=>({getTracks:()=>[{stop:stopTrack}]}));
 const old=Object.getOwnPropertyDescriptor(navigator,'mediaDevices'),oldRecorder=global.MediaRecorder;
 Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia}});
 class FakeRecorder {
  static isTypeSupported(){return true}
  mimeType='audio/webm;codecs=opus';state='inactive';
  ondataavailable?: (e:{data:Blob})=>void;onstop?:()=>void;onerror?:()=>void;
  start(){this.state='recording'}
  stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['audio-fixture'])});this.onstop?.()}
 }
 global.MediaRecorder=FakeRecorder as unknown as typeof MediaRecorder;
 try{
  render(<CrmAttachmentButtons disabled={false} onFile={onFile} onError={onError} onRecording={onRecording}/>);
  expect(getUserMedia).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Gravar áudio'}));
  const stop=await screen.findByRole('button',{name:'Parar gravação e revisar áudio'});
  expect(getUserMedia).toHaveBeenCalledWith({audio:true});expect(onFile).not.toHaveBeenCalled();
  fireEvent.click(stop);
  expect(onFile).toHaveBeenCalledWith(expect.objectContaining({name:'audio.webm',type:'audio/webm'}));
  expect(stopTrack).toHaveBeenCalled();expect(global.fetch).not.toHaveBeenCalled();
 }finally{if(old)Object.defineProperty(navigator,'mediaDevices',old);else delete (navigator as any).mediaDevices;global.MediaRecorder=oldRecorder;}
});
