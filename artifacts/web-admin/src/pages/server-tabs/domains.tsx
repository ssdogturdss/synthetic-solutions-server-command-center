import { useListDomains } from '@workspace/api-client-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Globe } from 'lucide-react';

export default function ServerDomains({ serverId }: { serverId: number }) {
  const { data: domains, isLoading } = useListDomains(serverId, { query: { enabled: !!serverId } });

  return (
    <div className="space-y-4">
      <div className="border border-border rounded-lg bg-card overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Domain</TableHead>
              <TableHead>Provider</TableHead>
              <TableHead>SSL Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={3} className="text-center py-4">Loading...</TableCell></TableRow>
            ) : domains?.length === 0 ? (
              <TableRow><TableCell colSpan={3} className="text-center py-4 text-muted-foreground">No domains configured.</TableCell></TableRow>
            ) : (
              domains?.map(d => (
                <TableRow key={d.id}>
                  <TableCell className="font-medium flex items-center gap-2">
                    <Globe className="w-4 h-4 text-muted-foreground" />
                    {d.name}
                  </TableCell>
                  <TableCell className="text-sm">{d.dnsProvider || '-'}</TableCell>
                  <TableCell>
                    <Badge variant={d.sslStatus === 'ACTIVE' ? 'default' : 'secondary'}>{d.sslStatus}</Badge>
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
