import { KeyRound, ShieldCheck, Sparkles } from 'lucide-react';
import { LogoMark } from '@/components/brand';
import { Pip } from '@/components/pip/Pip';

const PERKS = [
  {
    icon: ShieldCheck,
    title: 'Your games stay yours',
    body: 'Library, analysis and Passbook remain private in this browser.',
  },
  {
    icon: KeyRound,
    title: 'One simple identity',
    body: 'Google, GitHub, a magic link or a password — your choice.',
  },
  {
    icon: Sparkles,
    title: 'Always optional',
    body: 'Sign in only when you want a consistent Play Together name.',
  },
] as const;

function Pawn({ light }: { light: boolean }) {
  const fill = light ? '#f8f1e2' : '#171a24';
  const stroke = light ? 'rgba(37, 30, 20, 0.32)' : 'rgba(255, 255, 255, 0.2)';
  return (
    <svg
      viewBox="0 0 24 32"
      className="w-[64%] drop-shadow-[0_4px_4px_rgba(0,0,0,0.38)]"
      aria-hidden
    >
      <circle cx="12" cy="7" r="4.6" fill={fill} stroke={stroke} strokeWidth="0.7" />
      <path d="M8.1 12.8h7.8l1.5 9.6H6.6z" fill={fill} stroke={stroke} strokeWidth="0.7" strokeLinejoin="round" />
      <rect x="4.4" y="22.2" width="15.2" height="3.8" rx="1.9" fill={fill} stroke={stroke} strokeWidth="0.7" />
      <rect x="3.2" y="26" width="17.6" height="3.6" rx="1.8" fill={fill} stroke={stroke} strokeWidth="0.7" />
    </svg>
  );
}

function PieceCell({
  col,
  row,
  light,
}: {
  col: number;
  row: number;
  light: boolean;
}) {
  return (
    <div
      className="absolute flex items-center justify-center"
      style={{ left: `${col * 20}%`, top: `${row * 20}%`, width: '20%', height: '20%' }}
    >
      <Pawn light={light} />
    </div>
  );
}

function MiniBoard() {
  const cells = Array.from({ length: 25 }, (_, index) => {
    const row = Math.floor(index / 5);
    const col = index % 5;
    return { row, col, light: (row + col) % 2 === 0 };
  });
  return (
    <div className="relative mx-auto w-full max-w-[280px]">
      <div className="relative rotate-[-3deg] rounded-[24px] border border-white/10 bg-white/[0.055] p-3 shadow-[0_34px_70px_-28px_rgba(0,0,0,0.95)] backdrop-blur-sm transition-transform duration-500 hover:rotate-0">
        <div className="relative aspect-square w-full overflow-hidden rounded-[14px] ring-1 ring-black/40">
          <div className="grid h-full w-full grid-cols-5 grid-rows-5">
            {cells.map((cell) => (
              <div
                key={`${cell.row}-${cell.col}`}
                className={cell.light ? 'bg-board-light' : 'bg-board-dark'}
              />
            ))}
          </div>

          {/* En passant target square */}
          <div
            className="absolute rounded-[7px] bg-[#f2b84b]/20 ring-2 ring-[#f2b84b]/85 ring-inset"
            style={{ left: '20%', top: '20%', width: '20%', height: '20%' }}
          />

          {/* Diagonal capture arrow */}
          <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" aria-hidden>
            <defs>
              <linearGradient id="auth-arrow" x1="52" y1="52" x2="32" y2="32" gradientUnits="userSpaceOnUse">
                <stop stopColor="#f2b84b" stopOpacity="0.55" />
                <stop offset="1" stopColor="#ffd98a" />
              </linearGradient>
            </defs>
            <path
              d="M47 47 C43 42 39 38 34 33"
              fill="none"
              stroke="url(#auth-arrow)"
              strokeWidth="4.2"
              strokeLinecap="round"
              strokeDasharray="1 7"
            />
            <path d="M28.5 27.5 L40 29.5 L31.5 39.5 Z" fill="#ffd98a" />
          </svg>

          <PieceCell col={1} row={2} light={false} />
          <PieceCell col={2} row={2} light />
          <PieceCell col={3} row={1} light={false} />
        </div>
      </div>

      <div className="auth-float absolute -top-4 -right-2 flex items-center gap-2 rounded-full border border-white/10 bg-[#141824]/92 px-3 py-1.5 text-[11px] font-medium text-white/85 shadow-[0_16px_35px_-18px_rgba(0,0,0,0.9)] backdrop-blur-md sm:-right-5">
        <span className="size-1.5 rounded-full bg-[#4cc38a] shadow-[0_0_10px_#4cc38a]" aria-hidden />
        Analysis saved locally
      </div>

      <div className="auth-float-slow absolute -bottom-5 -left-2 rounded-2xl border border-white/10 bg-[#141824]/92 px-3.5 py-2.5 text-left shadow-[0_18px_38px_-20px_rgba(0,0,0,0.95)] backdrop-blur-md sm:-left-5">
        <p className="font-mono text-[10px] tracking-[0.12em] text-white/45 uppercase">Passbook</p>
        <p className="mt-0.5 text-xs font-semibold text-white">Spaced review</p>
      </div>
    </div>
  );
}

/** Desktop showcase panel beside the sign-in form. */
export function AuthShowcase() {
  return (
    <aside className="relative hidden overflow-hidden bg-[#0c0f17] p-9 text-white lg:flex lg:flex-col lg:justify-between xl:p-11">
      <div aria-hidden className="auth-dot-grid pointer-events-none absolute inset-0 opacity-60" />
      <div
        aria-hidden
        className="pointer-events-none absolute -top-32 -left-24 size-[420px] rounded-full bg-[radial-gradient(circle,rgba(242,184,75,0.22),transparent_65%)] blur-2xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -right-28 bottom-0 size-[380px] rounded-full bg-[radial-gradient(circle,rgba(90,169,245,0.16),transparent_65%)] blur-2xl"
      />

      <div className="relative">
        <div className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-[13px] border border-white/10 bg-white/[0.06] shadow-inner">
            <LogoMark size={26} />
          </span>
          <div className="leading-tight">
            <p className="font-display text-[17px] font-semibold tracking-tight text-white">En Passant</p>
            <p className="font-pixel text-[10px] tracking-[0.16em] text-white/40 uppercase">Account</p>
          </div>
        </div>

        <div className="mt-9 max-w-[30rem]">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.055] px-2.5 py-1 text-[10px] font-semibold tracking-[0.14em] text-[#f2b84b] uppercase">
            <Sparkles className="size-3" aria-hidden /> Local-first chess coach
          </span>
          <h2 className="mt-4 font-display text-[2.35rem] leading-[1.06] font-semibold tracking-[-0.035em] text-balance xl:text-[2.65rem]">
            Catch what you{' '}
            <span className="bg-gradient-to-r from-[#f2b84b] via-[#ffe0a3] to-[#d9a13c] bg-clip-text text-transparent">
              passed by.
            </span>
          </h2>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-white/58 text-pretty">
            Sign in to keep one identity for Play Together. Your library, analysis and Passbook stay private in this
            browser either way.
          </p>
        </div>

        <div className="relative mt-8 mb-8">
          <MiniBoard />
        </div>
      </div>

      <div className="relative space-y-3">
        <ul className="space-y-2.5">
          {PERKS.map((perk) => {
            const Icon = perk.icon;
            return (
              <li key={perk.title} className="flex items-start gap-3">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-[10px] border border-white/10 bg-white/[0.055] text-[#f2b84b]">
                  <Icon className="size-[15px]" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-white/90">{perk.title}</span>
                  <span className="block text-[11.5px] leading-snug text-white/45">{perk.body}</span>
                </span>
              </li>
            );
          })}
        </ul>

        <div className="mt-5 flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-2.5 backdrop-blur-sm">
          <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/[0.06] bg-white/[0.04]">
            <span className="scale-[0.44]">
              <Pip state="point" size={3} />
            </span>
          </span>
          <p className="text-xs leading-relaxed text-white/60 text-pretty">
            <span className="font-semibold text-white/85">Pip:</span> “I remember the moves you&apos;d rather forget.”
          </p>
        </div>
      </div>
    </aside>
  );
}
