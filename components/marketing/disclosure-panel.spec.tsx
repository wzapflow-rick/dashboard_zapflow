import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import QRCode from 'qrcode';
import jsPDF from 'jspdf';
import { getMyPublicMenuLink } from '@/app/actions/menu-disclosure';
import DisclosurePanel from './disclosure-panel';

jest.mock('@/app/actions/menu-disclosure', () => ({ getMyPublicMenuLink: jest.fn() }));
jest.mock('qrcode', () => ({ toDataURL: jest.fn(async () => 'data:image/png;base64,QA') }));
jest.mock('jspdf', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('motion/react', () => ({
  motion: {
    div: ({ initial, animate, transition, ...props }: Record<string, unknown>) => React.createElement('div', props),
  },
}));

afterEach(() => jest.restoreAllMocks());

test('QR, cópia, abertura e compartilhamento usam exatamente o endereço oficial', async () => {
  const url = 'https://cardapio.wzapflow.com.br/menu/minha-loja-qa';
  const writeText = jest.fn(async () => {});
  const before = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  jest.mocked(getMyPublicMenuLink).mockResolvedValueOnce({ url, nome: 'Nome da loja QA' });
  try {
    render(<DisclosurePanel />);
    expect(await screen.findByText(url.replace('https://', ''))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Visualizar Cardápio' })).toHaveAttribute('href', url);
    const share = new URL(screen.getByRole('link', { name: 'Compartilhar' }).getAttribute('href')!);
    expect(share.searchParams.get('text')).toContain(url);
    await waitFor(() => expect(QRCode.toDataURL).toHaveBeenCalledWith(url, expect.any(Object)));
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    expect(writeText).toHaveBeenCalledWith(url);
    expect(await screen.findByRole('button', { name: 'Copiado!' })).toBeInTheDocument();
  } finally {
    if (before) Object.defineProperty(navigator, 'clipboard', before);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

test('não oferece endereço inventado se não há link seguro', async () => {
  jest.mocked(QRCode.toDataURL).mockClear();
  jest.mocked(getMyPublicMenuLink).mockResolvedValueOnce(null);
  render(<DisclosurePanel />);
  expect(await screen.findByText('Link do cardápio indisponível.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Copiar' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Baixar PDF para Impressão' })).toBeDisabled();
  expect(screen.queryByRole('link', { name: 'Visualizar Cardápio' })).not.toBeInTheDocument();
  expect(QRCode.toDataURL).not.toHaveBeenCalled();
});

test('só gera o PDF depois de ter exatamente a imagem do QR que apareceu na tela', async () => {
  const url = 'https://cardapio.wzapflow.com.br/menu/teste-qr';
  const qr = 'data:image/png;base64,QA';
  const doc = {
    internal: { pageSize: { getWidth: () => 148 } },
    setFontSize: jest.fn(), setFont: jest.fn(), setTextColor: jest.fn(),
    text: jest.fn(), addImage: jest.fn(), save: jest.fn(),
  };
  jest.mocked(jsPDF).mockReset().mockImplementation(() => doc as unknown as jsPDF);
  jest.mocked(getMyPublicMenuLink).mockResolvedValueOnce({ url, nome: 'Loja QA' });
  let emitQr!: (image: string) => void;
  const pendingQr = new Promise<string>((resolve) => { emitQr = resolve; });
  jest.mocked(QRCode.toDataURL).mockImplementationOnce(() => pendingQr);

  render(<DisclosurePanel />);
  expect(await screen.findByRole('status')).toHaveTextContent('Gerando QR Code');
  const button = screen.getByRole('button', { name: 'Baixar PDF para Impressão' });
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(jsPDF).not.toHaveBeenCalled();

  await act(async () => emitQr(qr));
  expect(screen.getByRole('img', { name: 'QR Code do cardápio' })).toHaveAttribute('src', qr);
  expect(button).toBeEnabled();
  fireEvent.click(button);
  await waitFor(() => expect(doc.save).toHaveBeenCalledWith('Loja-QA-cardapio-qr.pdf'));
  expect(jsPDF).toHaveBeenCalledWith({ orientation: 'portrait', unit: 'mm', format: 'a5' });
  expect(doc.addImage).toHaveBeenCalledWith(qr, 'PNG', 34, 50, 80, 80);
  expect(doc.text).toHaveBeenCalledWith(url, 74, 145, expect.objectContaining({ align: 'center' }));
  expect(doc.addImage.mock.invocationCallOrder[0]).toBeLessThan(doc.save.mock.invocationCallOrder[0]);
});

test('falha ao gerar o QR mantém o PDF bloqueado e oferece uma nova tentativa', async () => {
  const url = 'https://cardapio.wzapflow.com.br/menu/teste-retry';
  jest.mocked(getMyPublicMenuLink).mockResolvedValueOnce({ url, nome: 'Loja QA' });
  jest.mocked(QRCode.toDataURL).mockImplementationOnce(async () => { throw new Error('falha simulada'); });
  render(<DisclosurePanel />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível gerar o QR Code');
  const button = screen.getByRole('button', { name: 'Baixar PDF para Impressão' });
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Tentar gerar novamente' }));
  await screen.findByRole('img', { name: 'QR Code do cardápio' });
  expect(button).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
