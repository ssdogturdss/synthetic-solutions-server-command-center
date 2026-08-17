/**
 * Web Admin — retired.
 *
 * All features have been consolidated into the Synthetic Solutions mobile app.
 * Scan the QR code with Expo Go (iOS/Android) or open the app directly on your device.
 */
import { Server, Smartphone, ArrowRight } from 'lucide-react';

const EXPO_URL = typeof window !== 'undefined'
  ? `exp://${window.location.hostname}`
  : '';

export default function App() {
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-background text-foreground p-6">
      {/* Glow */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        <div className="absolute top-[-20%] left-[-10%] w-[50%] h-[50%] rounded-full bg-primary/5 blur-[120px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] rounded-full bg-primary/5 blur-[100px]" />
      </div>

      <div className="relative z-10 flex flex-col items-center gap-8 max-w-md w-full text-center">
        {/* Icon */}
        <div className="flex items-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-card border border-border flex items-center justify-center shadow-lg">
            <Server className="w-7 h-7 text-primary" />
          </div>
          <ArrowRight className="w-5 h-5 text-muted-foreground" />
          <div className="w-14 h-14 rounded-2xl bg-card border border-border flex items-center justify-center shadow-lg">
            <Smartphone className="w-7 h-7 text-primary" />
          </div>
        </div>

        {/* Heading */}
        <div className="space-y-2">
          <h1 className="text-2xl font-bold tracking-tight">Moved to the mobile app</h1>
          <p className="text-muted-foreground text-sm leading-relaxed">
            Everything from this panel — servers, terminal, logs, Docker, VMs, AI assistant,
            credentials, audit log, and more — is now in the Synthetic Solutions mobile app.
          </p>
        </div>

        {/* Steps */}
        <div className="w-full bg-card border border-border rounded-xl p-5 text-left space-y-4">
          <Step n={1} text="Download Expo Go on your iOS or Android device" />
          <Step n={2} text="Open the mobile artifact in the Replit preview pane" />
          <Step n={3} text="Scan the QR code — you're in, no login needed" />
        </div>

        <p className="text-xs text-muted-foreground">
          The app authenticates automatically. No password required.
        </p>
      </div>
    </div>
  );
}

function Step({ n, text }: { n: number; text: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center text-primary text-xs font-bold">
        {n}
      </span>
      <p className="text-sm text-foreground leading-snug pt-0.5">{text}</p>
    </div>
  );
}
