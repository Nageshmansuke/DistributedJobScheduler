import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { orgApi, projectApi, queueApi, apiErrorMessage } from "../services/api";
import type { Organization, Project, Queue } from "../types/api";
import { useAuth } from "./AuthContext";

const ORG_KEY = "pq_org";
const PROJECT_KEY = "pq_project";

type WorkspaceContextValue = {
  organizations: Organization[];
  projects: Project[];
  queues: Queue[];
  organization: Organization | null;
  project: Project | null;
  role: Organization["role"] | null;
  loading: boolean;
  error: string | null;
  selectOrganization: (id: string) => void;
  selectProject: (id: string) => void;
  refresh: () => Promise<void>;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [queues, setQueues] = useState<Queue[]>([]);
  const [organizationId, setOrganizationId] = useState<string | null>(() => localStorage.getItem(ORG_KEY));
  const [projectId, setProjectId] = useState<string | null>(() => localStorage.getItem(PROJECT_KEY));
  const [role, setRole] = useState<Organization["role"] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) {
      setOrganizations([]);
      setProjects([]);
      setQueues([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const orgPage = await orgApi.list();
      setOrganizations(orgPage.items);
      const nextOrgId =
        orgPage.items.find((item) => item.id === organizationId)?.id ?? orgPage.items[0]?.id ?? null;
      if (nextOrgId !== organizationId) {
        setOrganizationId(nextOrgId);
      }
      if (nextOrgId) {
        localStorage.setItem(ORG_KEY, nextOrgId);
        const [detail, projectPage] = await Promise.all([orgApi.get(nextOrgId), projectApi.list(nextOrgId)]);
        setRole(detail.organization.role ?? "MEMBER");
        setProjects(projectPage.items);
        const nextProjectId =
          projectPage.items.find((item) => item.id === projectId)?.id ?? projectPage.items[0]?.id ?? null;
        if (nextProjectId !== projectId) {
          setProjectId(nextProjectId);
        }
        if (nextProjectId) {
          localStorage.setItem(PROJECT_KEY, nextProjectId);
          const queuePage = await queueApi.list(nextProjectId);
          setQueues(queuePage.items);
        } else {
          localStorage.removeItem(PROJECT_KEY);
          setQueues([]);
        }
      } else {
        localStorage.removeItem(ORG_KEY);
        localStorage.removeItem(PROJECT_KEY);
        setProjects([]);
        setQueues([]);
        setRole(null);
      }
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user, organizationId, projectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selectOrganization = useCallback((id: string) => {
    setOrganizationId(id);
    localStorage.setItem(ORG_KEY, id);
    setProjectId(null);
    localStorage.removeItem(PROJECT_KEY);
  }, []);

  const selectProject = useCallback((id: string) => {
    setProjectId(id);
    localStorage.setItem(PROJECT_KEY, id);
  }, []);

  const organization = organizations.find((item) => item.id === organizationId) ?? null;
  const project = projects.find((item) => item.id === projectId) ?? null;

  const value = useMemo(
    () => ({
      organizations,
      projects,
      queues,
      organization,
      project,
      role,
      loading,
      error,
      selectOrganization,
      selectProject,
      refresh,
    }),
    [
      organizations,
      projects,
      queues,
      organization,
      project,
      role,
      loading,
      error,
      selectOrganization,
      selectProject,
      refresh,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspace must be used inside WorkspaceProvider");
  }
  return context;
}
