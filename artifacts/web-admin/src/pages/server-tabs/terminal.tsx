import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { Button } from '@/components/ui/button';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';

export default function ServerTerminal({ serverId }: { serverId: number }) {
  const terminalRef = useRef<HTMLDivElement>(null);
  const termInstance = useRef<Terminal | null>(null);
  const fitAddon = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const { token } = useAuth();
  
  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');

  const connect = () => {
    if (wsRef.current) {
      wsRef.current.close();
    }
    
    setStatus('connecting');
    const wsUrl = `${window.location.origin.replace('https', 'wss').replace('http', 'ws')}/api/ws/terminal`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      // Send auth
      ws.send(JSON.stringify({ type: 'auth', token, serverId }));
    };

    ws.onmessage = (e) => {
      if (typeof e.data === 'string') {
        try {
          const parsed = JSON.parse(e.data);
          if (parsed.type === 'auth_ok') {
            setStatus('connected');
            termInstance.current?.focus();
          } else if (parsed.type === 'connected') {
             // Initial greeting
          } else if (parsed.type === 'exit') {
            setStatus('disconnected');
            ws.close();
          }
        } catch {
          // If not JSON, it's raw terminal output
          termInstance.current?.write(e.data);
        }
      } else {
        // Blob / arraybuffer ? Read as text
      }
    };

    ws.onclose = () => {
      setStatus('disconnected');
    };
    
    ws.onerror = () => {
      setStatus('disconnected');
    };
  };

  useEffect(() => {
    if (!terminalRef.current) return;

    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"Spline Sans Mono", monospace',
      fontSize: 14,
      theme: {
        background: '#0a0a0f', // Match our bg-card/bg-background
        foreground: '#f8f9fa',
        cursor: '#00cc66', // Primary accent
        selectionBackground: '#1a1a24',
      }
    });
    
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    
    term.open(terminalRef.current);
    fit.fit();
    
    termInstance.current = term;
    fitAddon.current = fit;

    term.onData((data) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(data);
      }
    });

    const handleResize = () => fit.fit();
    window.addEventListener('resize', handleResize);

    connect();

    return () => {
      window.removeEventListener('resize', handleResize);
      term.dispose();
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId, token]);

  return (
    <div className="flex flex-col h-full absolute inset-0">
      {status === 'disconnected' && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <div className="text-center space-y-4">
            <p className="text-lg font-medium text-destructive">Connection Lost</p>
            <Button onClick={connect}>
              <RefreshCw className="w-4 h-4 mr-2" />
              Reconnect
            </Button>
          </div>
        </div>
      )}
      <div className="flex-1 w-full h-full bg-[#0a0a0f] rounded-lg border border-border p-2 overflow-hidden relative">
        <div ref={terminalRef} className="w-full h-full xterm-wrapper" />
      </div>
    </div>
  );
}
