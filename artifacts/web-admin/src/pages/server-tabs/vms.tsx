import { useListVms } from '@workspace/api-client-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Cpu } from 'lucide-react';

export default function ServerVMs({ serverId }: { serverId: number }) {
  const { data: vms, isLoading } = useListVms(serverId, { query: { enabled: !!serverId } });

  return (
    <div className="space-y-4">
      <div className="border border-border rounded-lg bg-card overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>CPU / RAM</TableHead>
              <TableHead>Disk</TableHead>
              <TableHead>OS</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={5} className="text-center py-4">Loading...</TableCell></TableRow>
            ) : vms?.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="text-center py-4 text-muted-foreground">No VMs found.</TableCell></TableRow>
            ) : (
              vms?.map(vm => (
                <TableRow key={vm.id}>
                  <TableCell className="font-medium flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-muted-foreground" />
                    {vm.name}
                  </TableCell>
                  <TableCell>
                    <Badge variant={vm.status === 'RUNNING' ? 'default' : 'secondary'}>{vm.status}</Badge>
                  </TableCell>
                  <TableCell className="text-sm">{vm.cpuCount} vCPU / {vm.ramMb} MB</TableCell>
                  <TableCell className="text-sm">{vm.diskGb} GB</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{vm.os || 'Unknown'}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
