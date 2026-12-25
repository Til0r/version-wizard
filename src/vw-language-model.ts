import {
  CancellationTokenSource,
  LanguageModelChatMessage,
  lm,
  ProgressLocation,
  window,
} from 'vscode';
import { Ask } from './core/vw-assistant';

const TIMEOUT_MS = 30_000;

/**
 * Asks a model that is already available in VS Code (for example through GitHub Copilot).
 * No API keys. VS Code asks the user for consent the first time.
 */
export function createAsk(modelFamily: string, timeout = TIMEOUT_MS): Ask {
  return (prompt) =>
    Promise.resolve(
      window.withProgress(
        {
          location: ProgressLocation.Notification,
          title: 'Version Wizard is asking the model',
          cancellable: true,
        },
        async (_progress, userCancel) => {
          const source = new CancellationTokenSource();
          let timer: NodeJS.Timeout | undefined;

          const stopped = new Promise<never>((_resolve, reject) => {
            const stop = (reason: string) => {
              source.cancel();
              reject(new Error(reason));
            };
            timer = setTimeout(() => stop('The model took too long.'), timeout);
            userCancel.onCancellationRequested(() => stop('Cancelled.'));
          });

          const reply = async () => {
            const [model] = await lm.selectChatModels(modelFamily ? { family: modelFamily } : {});
            if (!model) throw new Error('No language model is available in VS Code.');

            const response = await model.sendRequest(
              [LanguageModelChatMessage.User(prompt)],
              {},
              source.token,
            );

            let text = '';
            for await (const fragment of response.text) text += fragment;
            return text;
          };

          try {
            // The race also covers a provider that ignores the cancellation token.
            return await Promise.race([reply(), stopped]);
          } finally {
            clearTimeout(timer);
            source.dispose();
          }
        },
      ),
    );
}
