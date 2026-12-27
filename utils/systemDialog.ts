/**
 * Tracks system dialogs the app has opened (permission prompts, turning
 * Bluetooth on, pairing). They send the app to the background like a real app
 * switch, so `providers/AuthProvider.tsx` gives the agent longer to answer one
 * before the PIN lock applies.
 */
let openDialogs = 0;

export async function withSystemDialog<T>(show: () => Promise<T>): Promise<T> {
  openDialogs += 1;
  try {
    return await show();
  } finally {
    openDialogs -= 1;
  }
}

export function isSystemDialogOpen() {
  return openDialogs > 0;
}
