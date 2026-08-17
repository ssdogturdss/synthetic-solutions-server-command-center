import { useState, useEffect, useCallback } from 'react';
import Editor from '@monaco-editor/react';
import { useAuth } from '@/hooks/use-auth';
import { Folder, File as FileIcon, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useToast } from '@/hooks/use-toast';

interface FileNode {
  name: string;
  path: string;
  isDirectory: boolean;
  size?: number;
}

export default function ServerFiles({ serverId }: { serverId: number }) {
  const { token } = useAuth();
  const { toast } = useToast();
  
  const [currentPath, setCurrentPath] = useState('/');
  const [files, setFiles] = useState<FileNode[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);

  const fetchFiles = useCallback(async (path: string) => {
    setIsLoadingFiles(true);
    try {
      const res = await fetch(`/api/servers/${serverId}/files?path=${encodeURIComponent(path)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to load directory');
      const data = await res.json();
      setFiles(data.files || []);
      setCurrentPath(path);
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    } finally {
      setIsLoadingFiles(false);
    }
  }, [serverId, token, toast]);

  useEffect(() => {
    fetchFiles('/');
  }, [fetchFiles]);

  const handleSelectFile = async (file: FileNode) => {
    if (file.isDirectory) {
      fetchFiles(file.path);
    } else {
      try {
        const res = await fetch(`/api/files/read?serverId=${serverId}&path=${encodeURIComponent(file.path)}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) throw new Error('Failed to read file');
        const data = await res.text();
        setFileContent(data);
        setSelectedFile(file.path);
      } catch (err: any) {
        toast({ title: 'Error', description: err.message, variant: 'destructive' });
      }
    }
  };

  const handleSave = async () => {
    if (!selectedFile) return;
    setIsSaving(true);
    try {
      const res = await fetch('/api/files/write', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ serverId, path: selectedFile, content: fileContent })
      });
      if (!res.ok) throw new Error('Failed to save file');
      toast({ title: 'Saved', description: 'File written successfully.' });
    } catch (err: any) {
      toast({ title: 'Error', description: err.message, variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  const navigateUp = () => {
    if (currentPath === '/') return;
    const parts = currentPath.replace(/\/$/, '').split('/');
    parts.pop();
    const upPath = parts.length === 1 && parts[0] === '' ? '/' : parts.join('/') || '/';
    fetchFiles(upPath);
  };

  return (
    <div className="flex h-full absolute inset-0 gap-4">
      {/* Sidebar Tree */}
      <div className="w-64 flex flex-col border border-border bg-card rounded-lg overflow-hidden shrink-0">
        <div className="p-2 border-b border-border flex items-center justify-between bg-muted/50">
          <div className="text-xs font-mono truncate px-2" title={currentPath}>
            {currentPath}
          </div>
        </div>
        {currentPath !== '/' && (
          <div 
            className="flex items-center gap-2 p-2 px-4 hover:bg-accent cursor-pointer text-sm"
            onClick={navigateUp}
          >
            <Folder className="w-4 h-4 text-muted-foreground" />
            <span>..</span>
          </div>
        )}
        <ScrollArea className="flex-1">
          {isLoadingFiles ? (
            <div className="p-4 text-center text-xs text-muted-foreground">Loading...</div>
          ) : (
            <div className="py-1">
              {files.map(f => (
                <div 
                  key={f.path} 
                  className={`flex items-center gap-2 px-4 py-1.5 hover:bg-accent cursor-pointer text-sm ${selectedFile === f.path ? 'bg-primary/10 text-primary' : ''}`}
                  onClick={() => handleSelectFile(f)}
                >
                  {f.isDirectory ? (
                    <Folder className="w-4 h-4 text-blue-400" />
                  ) : (
                    <FileIcon className="w-4 h-4 text-muted-foreground" />
                  )}
                  <span className="truncate">{f.name}</span>
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
      </div>

      {/* Editor */}
      <div className="flex-1 border border-border bg-card rounded-lg flex flex-col overflow-hidden relative">
        {selectedFile ? (
          <>
            <div className="h-10 border-b border-border flex items-center justify-between px-4 bg-muted/50">
              <span className="text-sm font-mono text-muted-foreground">{selectedFile}</span>
              <Button size="sm" variant="ghost" onClick={handleSave} disabled={isSaving}>
                <Save className="w-4 h-4 mr-2" />
                {isSaving ? 'Saving...' : 'Save'}
              </Button>
            </div>
            <div className="flex-1 relative">
              <Editor
                height="100%"
                theme="vs-dark"
                path={selectedFile}
                value={fileContent}
                onChange={val => setFileContent(val || '')}
                options={{
                  minimap: { enabled: false },
                  fontSize: 14,
                  fontFamily: '"Spline Sans Mono", monospace',
                  wordWrap: 'on',
                }}
              />
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-muted-foreground">
            Select a file to edit
          </div>
        )}
      </div>
    </div>
  );
}
