import { createContext } from "react";

export type BusinessAgentPageScope = {
  coreId: string;
  pageId: string;
  lifetime: string;
  current(): boolean;
};

export const BusinessAgentPageContext = createContext<BusinessAgentPageScope | null>(null);
export const BusinessAgentPage = BusinessAgentPageContext.Provider;
