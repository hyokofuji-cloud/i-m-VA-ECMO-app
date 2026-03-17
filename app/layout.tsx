import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '院内用ECPR判断支援',
  description: 'ECPR適応判断と次アクションを可視化する院内支援アプリ'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
