import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import icon from '@/app/apple-icon.png';
import styles from './information.module.css';

export function ContactLink() {
  return (
    <a href="https://thomasdevito.me/#contact">
      Contact Thomas DeVito <ArrowUpRight size={16} aria-hidden="true" />
    </a>
  );
}

export default function InformationPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.page}>
      <header>
        <Link href="/" prefetch={false} className={styles.brand}>
          <Image src={icon} alt="" width={40} height={40} unoptimized />
          <span>FlowPath <strong>News</strong></span>
        </Link>
        <nav aria-label="iPhone information">
          <Link href="/support" aria-current={title === 'Support' ? 'page' : undefined}>Support</Link>
          <Link href="/privacy" aria-current={title === 'Privacy policy' ? 'page' : undefined}>Privacy</Link>
        </nav>
      </header>
      <main>
        <div className={styles.eyebrow}>FlowPath News for iPhone</div>
        <h1>{title}</h1>
        {children}
      </main>
      <footer>
        <Link href="/support">iPhone support</Link>
        <Link href="/privacy">Privacy policy</Link>
      </footer>
    </div>
  );
}
