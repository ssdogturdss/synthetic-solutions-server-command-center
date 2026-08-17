import { useState, useEffect, useRef } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { RefreshCw } from 'lucide-react';
import { Input } from '@/components/ui/input';

export default function ServerLogs({ serverId }: { serverId: number }) {
  const { token } = useAuth();
  const [logType, setLogType] = useState('system');
  const [serviceName, setServiceName] = useState('');
  const [logs, setLogs] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  
  const scrollRef = useRef<HTMLDivElement>(null);

  const fetchLogs = async () => {
    setIsLoading(true);
    try {
      let url = `/api/servers/${serverId}/logs/${logType}`;
      if (logType === 'service') {
        if (!serviceName) {
          setLogs('Enter a service name (e.g. docker, sshd) to view logs.');
          setIsLoading(false);
          return;
        }
        url += `/${serviceName}?lines=200`;
      }
      
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      
      if (!res.ok) throw new Error('Failed to fetch logs');
      
      // Some endpoints might return text, some might return JSON { logs: string }
      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const data = await res.json();
        setLogs(data.logs || data.lines?.join('\n') || JSON.stringify(data, null, 2));
      } else {
        const text = await res.text();
        setLogs(text);
      }
    } catch (err: any) {
      setLogs(`Error: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logType]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs]);

  return (
    <div className="flex flex-col h-full absolute inset-0 space-y-4">
      <div className="flex items-center gap-4 shrink-0">
        <Select value={logType} onValueChange={setLogType}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Select Log Type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="system">System Logs</SelectItem>
            <SelectItem value="nginx">NGINX Logs</SelectItem>
            <SelectItem value="service">Service Logs</SelectItem>
          </SelectContent>
        </Select>

        {logType === 'service' && (
          <Input 
            placeholder="Service name (e.g. sshd)" 
            value={serviceName}
            onChange={(e) => setServiceName(e.target.value)}
            className="w-48"
          />
        )}

        <Button variant="secondary" onClick={fetchLogs} disabled={isLoading}>
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <div 
        ref={scrollRef}
        className="flex-1 bg-[#0a0a0f] border border-border rounded-lg overflow-y-auto p-4 font-mono text-xs text-muted-foreground whitespace-pre-wrap break-words"
      >
        {isLoading && !logs ? 'Loading logs...' : logs || 'No logs found.'}
      </div>
    </div>
  );
}
