/**
 * Safe mobile vibration (Haptics) helper wrapping `navigator.vibrate`.
 * Gracefully no-ops on iOS Safari / desktop browsers without throwing errors.
 */

const HAPTICS_STORAGE_KEY = 'tlmn_haptics_enabled';

class HapticsController {
  private enabled: boolean;

  constructor() {
    this.enabled = this.loadPreference();
  }

  private loadPreference(): boolean {
    if (typeof window === 'undefined') return true;
    const saved = window.localStorage.getItem(HAPTICS_STORAGE_KEY);
    return saved === null ? true : saved === 'true';
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(next: boolean): void {
    this.enabled = next;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(HAPTICS_STORAGE_KEY, String(next));
    }
  }

  private vibrate(pattern: number | number[]): void {
    if (!this.enabled) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return;
    }
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore browser/device restrictions
    }
  }

  /** Rung 2 nhịp ngắn khi tới lượt của bản thân */
  vibrateYourTurn(): void {
    this.vibrate([120, 60, 120]);
  }

  /** Rung mạnh cho sự kiện đặc biệt (Chặt Heo, Tới Trắng, Cướp Vòng) */
  vibrateSpecialEvent(): void {
    this.vibrate([180, 60, 180]);
  }

  /** Rung phản hồi rất nhẹ khi chạm chọn lá bài */
  vibrateCardTap(): void {
    this.vibrate([15]);
  }
}

export const haptics = new HapticsController();
