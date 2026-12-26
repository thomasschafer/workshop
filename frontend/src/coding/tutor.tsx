import type { Conversation } from "../hooks/useConversation";
import type { SavedQuestions } from "../hooks/useSavedQuestions";
import { DiscussView } from "../views/discuss";
import { Modal } from "../views/modal";

export interface TutorProps {
  conversation: Conversation;
  models: string[];
  model: string;
  onModel: (model: string) => void;
  online: boolean;
  saved: SavedQuestions;
}

/** The tutor, for hints that don't give the problem away, over the step being worked on. */
export function TutorSheet({ onClose, ...tutor }: TutorProps & { onClose: () => void }) {
  return (
    <Modal title="Tutor" onClose={onClose} shape="full">
      <TutorView {...tutor} />
    </Modal>
  );
}

/** The conversation with the tutor, in a sheet of its own or a pane beside the code. */
export function TutorView({ conversation, models, model, onModel, online, saved }: TutorProps) {
  return (
    <>
      {online ? null : (
        <p class="banner offline" role="status">
          The tutor needs the server, which can't be reached. Your conversation is kept here.
        </p>
      )}
      <DiscussView
        turns={conversation.turns}
        models={models}
        model={model}
        thinking={conversation.thinking}
        partial={conversation.partial}
        error={conversation.error}
        unanswered={conversation.unanswered}
        draft={conversation.draft}
        onDraft={conversation.setDraft}
        onModel={onModel}
        onSend={(text) => void conversation.send(text)}
        onCancel={conversation.cancel}
        onRetry={() => void conversation.retry()}
        onClear={conversation.clear}
        saved={saved}
        intro="Stuck? Ask for a hint. The tutor sees the problem, your plan and your code, and nudges you towards the next step without giving the solution away."
      />
    </>
  );
}
