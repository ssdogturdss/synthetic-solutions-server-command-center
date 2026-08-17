import { useParams, useLocation } from 'wouter';
import { useGetServer } from '@workspace/api-client-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Server, Activity, Terminal, FolderOpen, FileText, AppWindow, Cpu,
  Globe, Container, Shield, Database, ListChecks, Bot,
} from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';

// Tab Components
import ServerOverview from './server-tabs/overview';
import ServerTerminal from './server-tabs/terminal';
import ServerFiles from './server-tabs/files';
import ServerLogs from './server-tabs/logs';
import ServerApps from './server-tabs/apps';
import ServerVMs from './server-tabs/vms';
import ServerDocker from './server-tabs/docker';
import ServerDomains from './server-tabs/domains';
import ServerNginx from './server-tabs/nginx';
import ServerBackups from './server-tabs/backups';
import ServerJobs from './server-tabs/jobs';
import ServerAI from './server-tabs/ai';

export default function ServerDetail() {
  const params = useParams();
  const [, setLocation] = useLocation();

  const serverId = params?.id ? Number(params.id) : 0;
  const currentTab = params?.tab || 'overview';

  const { data: server, isLoading } = useGetServer(serverId, {
    query: { enabled: !!serverId },
  });

  if (isLoading) {
    return <div className="p-8"><Skeleton className="w-full h-32" /></div>;
  }

  if (!server) {
    return <div className="p-8 text-center text-muted-foreground">Server not found.</div>;
  }

  const handleTabChange = (val: string) => {
    if (val === 'overview') {
      setLocation(`/servers/${server.id}`);
    } else {
      setLocation(`/servers/${server.id}/${val}`);
    }
  };

  const tabs = [
    { value: 'overview',      label: 'Overview',   icon: Activity },
    { value: 'terminal',      label: 'Terminal',   icon: Terminal },
    { value: 'files',         label: 'Files',      icon: FolderOpen },
    { value: 'logs',          label: 'Logs',       icon: FileText },
    { value: 'applications',  label: 'Apps',       icon: AppWindow },
    { value: 'vms',           label: 'VMs',        icon: Cpu },
    { value: 'docker',        label: 'Docker',     icon: Container },
    { value: 'domains',       label: 'Domains',    icon: Globe },
    { value: 'nginx',         label: 'NGINX',      icon: Shield },
    { value: 'backups',       label: 'Backups',    icon: Database },
    { value: 'jobs',          label: 'Jobs',       icon: ListChecks },
    { value: 'ai',            label: 'AI',         icon: Bot },
  ];

  return (
    <div className="flex flex-col h-full space-y-6">
      <div className="flex items-center justify-between shrink-0">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-card border border-border flex items-center justify-center">
            <Server className="w-6 h-6 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-3">
              {server.name}
              <Badge variant={server.status === 'ONLINE' ? 'default' : 'destructive'}>
                {server.status}
              </Badge>
            </h1>
            <p className="text-sm text-muted-foreground font-mono">
              {server.host}:{server.port} • {server.osInfo || 'Unknown OS'}
            </p>
          </div>
        </div>
      </div>

      <Tabs value={currentTab} onValueChange={handleTabChange} className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <TabsList className="shrink-0 w-full justify-start overflow-x-auto rounded-none border-b border-border bg-transparent h-12 p-0 flex-nowrap">
          {tabs.map(tab => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className="data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-primary rounded-none h-full px-4 flex items-center gap-2 whitespace-nowrap"
            >
              <tab.icon className="w-4 h-4" />
              <span className="hidden sm:inline">{tab.label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="flex-1 min-h-0 overflow-y-auto pt-6 pb-2 relative">
          {currentTab === 'overview'     && <ServerOverview server={server} />}
          {currentTab === 'terminal'     && <ServerTerminal serverId={server.id} />}
          {currentTab === 'files'        && <ServerFiles serverId={server.id} />}
          {currentTab === 'logs'         && <ServerLogs serverId={server.id} />}
          {currentTab === 'applications' && <ServerApps serverId={server.id} />}
          {currentTab === 'vms'          && <ServerVMs serverId={server.id} />}
          {currentTab === 'docker'       && <ServerDocker serverId={server.id} />}
          {currentTab === 'domains'      && <ServerDomains serverId={server.id} />}
          {currentTab === 'nginx'        && <ServerNginx serverId={server.id} />}
          {currentTab === 'backups'      && <ServerBackups serverId={server.id} />}
          {currentTab === 'jobs'         && <ServerJobs serverId={server.id} />}
          {currentTab === 'ai'           && <ServerAI serverId={server.id} />}
        </div>
      </Tabs>
    </div>
  );
}
