import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "서울 나이트메이트",
  description: "서울 야간 여행 일정",
  other: { "page-type": "software", "site-kind": "software" },
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko" data-type="software">
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
