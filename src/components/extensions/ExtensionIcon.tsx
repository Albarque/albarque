import { Apple, BookOpen, Dumbbell, Footprints, Heart, NotebookPen, Puzzle, Repeat, Wallet } from "lucide-react";
const ICONS = { apple: Apple, wallet: Wallet, footprints: Footprints, repeat: Repeat, book: BookOpen, dumbbell: Dumbbell, heart: Heart, puzzle: Puzzle, notebook: NotebookPen };
/** An extension's icon from the fixed list a manifest may name. */
export function ExtensionIcon({ name, size = 16 }: { name: string; size?: number }) {
  const Icon = ICONS[name as keyof typeof ICONS] ?? Puzzle;
  return <Icon size={size} aria-hidden="true" />;
}
