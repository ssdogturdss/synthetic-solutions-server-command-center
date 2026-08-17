import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Play, Square, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';

export default function ServerDocker({ serverId }: { serverId: number }) {
  const { token } = useAuth();
  const { toast } = useToast();
  const [containers, setContainers] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const fetchContainers = async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/servers/${serverId}/docker/containers`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to fetch containers');
      const data = await res.json();
      setContainers(data.containers || []);
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchContainers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId]);

  const handleAction = async (containerId: string, action: string) => {
    try {
      const res = await fetch(`/api/servers/${serverId}/docker/containers/${containerId}/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error(`Failed to ${action}`);
      toast({ title: 'Success', description: `Container ${action} sent.` });
      fetchContainers();
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="border border-border rounded-lg bg-card overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Container</TableHead>
              <TableHead>Image</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={4} className="text-center py-4">Loading...</TableCell></TableRow>
            ) : containers.length === 0 ? (
              <TableRow><TableCell colSpan={4} className="text-center py-4 text-muted-foreground">No containers running.</TableCell></TableRow>
            ) : (
              containers.map(c => (
                <TableRow key={c.Id}>
                  <TableCell className="font-medium">{c.Names?.[0]?.replace('/', '') || c.Id.slice(0, 12)}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{c.Image}</TableCell>
                  <TableCell>
                    <Badge variant={c.State === 'running' ? 'default' : 'secondary'}>{c.State}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-2">
                      {c.State === 'running' ? (
                        <Button variant="ghost" size="icon" onClick={() => handleAction(c.Id, 'stop')}>
                          <Square className="w-4 h-4 text-muted-foreground hover:text-destructive" />
                        </Button>
                      ) : (
                        <Button variant="ghost" size="icon" onClick={() => handleAction(c.Id, 'start')}>
                          <Play className="w-4 h-4 text-primary" />
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" onClick={() => handleAction(c.Id, 'restart')}>
                        <RotateCw className="w-4 h-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
