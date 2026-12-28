import type { FindingSide, Motif } from '@/lib/types';

export interface DetectorOutput {
  motif: Motif;
  side: FindingSide;
  squares: string[];
  pieces: string[];
  proof: string[];
}
