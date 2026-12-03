// Funcao serverless do ShopFlow: consome eventos de pedido da fila SQS.
// Mensagens invalidas voltam para a fila e, apos 5 tentativas, a SQS as move para a DLQ.
exports.handler = async (event) => {
  const batchItemFailures = [];
  for (const record of event.Records) {
    try {
      const body = JSON.parse(record.body);
      if (body.simulateFailure) throw new Error('falha simulada para teste da DLQ');
      if (!body.orderId) throw new Error('evento sem orderId');
      console.log(JSON.stringify({ level: 'info', msg: 'evento de pedido processado', messageId: record.messageId, eventType: body.type, orderId: body.orderId, totalAmount: body.totalAmount, items: body.items, receiveCount: record.attributes.ApproximateReceiveCount }));
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', msg: 'falha ao processar evento', messageId: record.messageId, error: error.message, receiveCount: record.attributes.ApproximateReceiveCount }));
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
};
