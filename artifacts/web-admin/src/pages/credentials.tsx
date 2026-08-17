import { useState } from 'react';
import { useListCredentials, useCreateCredential, useDeleteCredential, getListCredentialsQueryKey } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { KeyRound, Plus, Trash2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

export default function Credentials() {
  const { data: credentials, isLoading } = useListCredentials();
  const createReq = useCreateCredential();
  const deleteReq = useDeleteCredential();
  
  const queryClient = useQueryClient();
  const { toast } = useToast();
  
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [service, setService] = useState('');
  const [value, setValue] = useState('');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    createReq.mutate({ data: { name, service, value } }, {
      onSuccess: () => {
        toast({ title: 'Created', description: 'Credential stored securely.' });
        setIsOpen(false);
        queryClient.invalidateQueries({ queryKey: getListCredentialsQueryKey() });
        setName('');
        setService('');
        setValue('');
      },
      onError: (err: any) => toast({ title: 'Error', description: err.message, variant: 'destructive' })
    });
  };

  const handleDelete = (id: number) => {
    if (!confirm('Delete this credential?')) return;
    deleteReq.mutate({ id }, {
      onSuccess: () => {
        toast({ title: 'Deleted', description: 'Credential removed.' });
        queryClient.invalidateQueries({ queryKey: getListCredentialsQueryKey() });
      },
      onError: (err: any) => toast({ title: 'Error', description: err.message, variant: 'destructive' })
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Credentials</h1>
          <p className="text-muted-foreground mt-1">Manage shared secrets and API keys.</p>
        </div>
        
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
          <DialogTrigger asChild>
            <Button className="shrink-0 gap-2">
              <Plus className="w-4 h-4" />
              Add Credential
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Store Credential</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-4 pt-4">
              <div className="space-y-2">
                <Label>Name</Label>
                <Input required value={name} onChange={e => setName(e.target.value)} placeholder="prod-db-password" />
              </div>
              <div className="space-y-2">
                <Label>Service</Label>
                <Input required value={service} onChange={e => setService(e.target.value)} placeholder="postgresql" />
              </div>
              <div className="space-y-2">
                <Label>Secret Value</Label>
                <Input type="password" required value={value} onChange={e => setValue(e.target.value)} placeholder="••••••••" />
              </div>
              <div className="pt-2 flex justify-end">
                <Button type="submit" disabled={createReq.isPending}>Save</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="border border-border rounded-lg bg-card overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Service</TableHead>
              <TableHead>Value</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={4} className="text-center py-8">Loading...</TableCell></TableRow>
            ) : credentials?.length === 0 ? (
              <TableRow><TableCell colSpan={4} className="text-center py-8 text-muted-foreground">No credentials stored.</TableCell></TableRow>
            ) : (
              credentials?.map(c => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-muted-foreground" />
                    {c.name}
                  </TableCell>
                  <TableCell className="text-sm">{c.service}</TableCell>
                  <TableCell className="text-sm text-muted-foreground font-mono">••••••••</TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="icon" onClick={() => handleDelete(c.id)}>
                      <Trash2 className="w-4 h-4 text-destructive" />
                    </Button>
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
