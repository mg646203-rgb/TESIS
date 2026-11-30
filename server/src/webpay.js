// Adaptador del SDK oficial de Transbank (Webpay Plus).
// Por defecto usa el ambiente de integración con las credenciales de prueba del propio SDK.
// En producción hay que definir WEBPAY_AMBIENTE=produccion, WEBPAY_COMMERCE_CODE y WEBPAY_API_KEY.

import { IntegrationApiKeys, IntegrationCommerceCodes, WebpayPlus } from 'transbank-sdk';

export function crearWebpay(env = process.env) {
  const produccion = env.WEBPAY_AMBIENTE === 'produccion';
  if (produccion && (!env.WEBPAY_COMMERCE_CODE || !env.WEBPAY_API_KEY)) {
    throw new Error('Para producción faltan WEBPAY_COMMERCE_CODE y WEBPAY_API_KEY');
  }
  const tx = produccion
    ? WebpayPlus.Transaction.buildForProduction(env.WEBPAY_COMMERCE_CODE, env.WEBPAY_API_KEY)
    : WebpayPlus.Transaction.buildForIntegration(
        IntegrationCommerceCodes.WEBPAY_PLUS,
        IntegrationApiKeys.WEBPAY,
      );
  return {
    crear: (buyOrder, sessionId, monto, urlRetorno) => tx.create(buyOrder, sessionId, monto, urlRetorno),
    confirmar: (token) => tx.commit(token),
  };
}
