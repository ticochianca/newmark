import { Manrope } from "next/font/google";
import "./globals.css";

// Manrope: geométrica e arredondada como o wordmark, com números de largura fixa para as tabelas
const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
  display: "swap",
});

export const metadata = {
  title: "Newmark Platform",
  description: "Gestão de Clientes e Contratos",
};

export default function RootLayout({ children }) {
  return (
    <html lang="pt-BR" className={manrope.variable}>
      <body>{children}</body>
    </html>
  );
}
