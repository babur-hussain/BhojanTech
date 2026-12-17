import {
  findActiveLoomiFlowIntegration,
  sendWhatsAppNotification,
  sendWhatsAppTemplate,
} from '../whatsappService';

export interface SendWhatsAppTemplateInput {
  restaurantId: string;
  branchId?: string;
  phone: string;
  templateName: string;
  languageCode: 'en' | 'hi';
  bodyParams: string[];
  buttonUrlParam?: string;
  correlationId: string;
}

export interface SendWhatsAppResult {
  success: boolean;
  metaMessageId?: string | null;
  errorCode?: string;
  errorMessage?: string;
  fallback?: boolean;
}

export interface WhatsAppSender {
  sendTemplate(input: SendWhatsAppTemplateInput): Promise<SendWhatsAppResult>;
  sendTextConfirmation?(input: {
    restaurantId: string;
    phone: string;
    message: string;
    correlationId: string;
  }): Promise<SendWhatsAppResult>;
}

export class LoomiFlowWhatsAppSender implements WhatsAppSender {
  async sendTemplate(input: SendWhatsAppTemplateInput): Promise<SendWhatsAppResult> {
    const integration = await findActiveLoomiFlowIntegration(input.restaurantId, input.branchId);
    if (!integration?.apiKey || !integration?.apiSecret) {
      return {
        success: false,
        errorCode: 'LOOMIFLOW_NOT_CONFIGURED',
        errorMessage: 'Active LoomiFlow integration is not configured for this restaurant',
        fallback: true,
      };
    }

    const components: any[] = [];
    if (input.bodyParams.length > 0) {
      components.push({
        type: 'body',
        parameters: input.bodyParams.map((text) => ({ type: 'text', text })),
      });
    }
    if (input.buttonUrlParam) {
      components.push({
        type: 'button',
        sub_type: 'url',
        index: '0',
        parameters: [{ type: 'text', text: input.buttonUrlParam }],
      });
    }

    const res = await sendWhatsAppTemplate(
      input.phone,
      input.templateName,
      input.languageCode,
      components,
      input.correlationId,
      integration.apiKey,
      integration.apiSecret
    );

    return {
      success: Boolean(res?.success),
      metaMessageId: res?.messageId || null,
      errorCode: (res as any)?.errorCode,
      errorMessage: res?.error,
      fallback: res?.fallback,
    };
  }

  async sendTextConfirmation(input: {
    restaurantId: string;
    phone: string;
    message: string;
    correlationId: string;
  }): Promise<SendWhatsAppResult> {
    const res = await sendWhatsAppNotification(input.phone, input.message, input.correlationId);
    return {
      success: Boolean(res?.success),
      metaMessageId: res?.messageId || null,
      errorCode: (res as any)?.errorCode,
      errorMessage: res?.error,
      fallback: res?.fallback,
    };
  }
}

const defaultSender = new LoomiFlowWhatsAppSender();
let activeSender: WhatsAppSender = defaultSender;

export function getWhatsAppSender(): WhatsAppSender {
  return activeSender;
}

export function setWhatsAppSenderForTesting(sender: WhatsAppSender | null): void {
  activeSender = sender || defaultSender;
}
