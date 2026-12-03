# Funcao serverless (Lambda) consumindo a fila SQS. No Learner Lab so existe a LabRole.
data "aws_iam_role" "lab" {
  name = "LabRole"
}

data "archive_file" "processar_pedido" {
  type        = "zip"
  source_dir  = "${path.module}/lambda/processar_pedido"
  output_path = "${path.module}/lambda/processar_pedido.zip"
}

resource "aws_cloudwatch_log_group" "processar_pedido" {
  name              = "/aws/lambda/${var.project}-processar-pedido"
  retention_in_days = 3
}

resource "aws_lambda_function" "processar_pedido" {
  function_name    = "${var.project}-processar-pedido"
  role             = data.aws_iam_role.lab.arn
  runtime          = "nodejs20.x"
  handler          = "index.handler"
  filename         = data.archive_file.processar_pedido.output_path
  source_code_hash = data.archive_file.processar_pedido.output_base64sha256
  timeout          = 30
  memory_size      = 128
  depends_on       = [aws_cloudwatch_log_group.processar_pedido]
}

resource "aws_lambda_event_source_mapping" "eventos" {
  event_source_arn        = aws_sqs_queue.eventos.arn
  function_name           = aws_lambda_function.processar_pedido.arn
  batch_size              = 5
  function_response_types = ["ReportBatchItemFailures"]
}

output "lambda_name" { value = aws_lambda_function.processar_pedido.function_name }
output "lambda_log_group" { value = aws_cloudwatch_log_group.processar_pedido.name }
