"use client";

// AI Elements' Confirmation, with its own state type instead of the AI SDK's (`ai` is not a dependency here):
// "approval-requested" shows the request and its actions; "approval-responded" shows Accepted or Rejected.
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type ComponentProps, createContext, type ReactNode, useContext } from "react";

export type ConfirmationState = "approval-requested" | "approval-responded";
/** `approved` is unset while the request is open. */
export type ConfirmationApproval = { id: string; approved?: boolean; reason?: string };

type ConfirmationContextValue = { approval: ConfirmationApproval; state: ConfirmationState };

const ConfirmationContext = createContext<ConfirmationContextValue | null>(null);

const useConfirmation = () => {
  const context = useContext(ConfirmationContext);
  if (!context) throw new Error("Confirmation components must be used within Confirmation");
  return context;
};

export type ConfirmationProps = ComponentProps<typeof Alert> & {
  approval?: ConfirmationApproval;
  state: ConfirmationState;
};

export const Confirmation = ({ className, approval, state, ...props }: ConfirmationProps) => {
  if (!approval) return null;
  return (
    <ConfirmationContext.Provider value={{ approval, state }}>
      <Alert className={cn("flex flex-col gap-2", className)} {...props} />
    </ConfirmationContext.Provider>
  );
};

export type ConfirmationTitleProps = ComponentProps<typeof AlertDescription>;

export const ConfirmationTitle = ({ className, ...props }: ConfirmationTitleProps) => <AlertDescription className={cn("inline", className)} {...props} />;

export const ConfirmationRequest = ({ children }: { children?: ReactNode }) => {
  const { state } = useConfirmation();
  return state === "approval-requested" ? children : null;
};

export const ConfirmationAccepted = ({ children }: { children?: ReactNode }) => {
  const { approval, state } = useConfirmation();
  return state === "approval-responded" && approval.approved === true ? children : null;
};

export const ConfirmationRejected = ({ children }: { children?: ReactNode }) => {
  const { approval, state } = useConfirmation();
  return state === "approval-responded" && approval.approved === false ? children : null;
};

export type ConfirmationActionsProps = ComponentProps<"div">;

export const ConfirmationActions = ({ className, ...props }: ConfirmationActionsProps) => {
  const { state } = useConfirmation();
  if (state !== "approval-requested") return null;
  return <div className={cn("flex items-center justify-end gap-2 self-end", className)} {...props} />;
};

export type ConfirmationActionProps = ComponentProps<typeof Button>;

export const ConfirmationAction = (props: ConfirmationActionProps) => <Button className="h-8 px-3 text-sm" type="button" {...props} />;
