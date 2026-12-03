terraform {
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 5.0" }
    random = { source = "hashicorp/random", version = "~> 3.0" }
  }
}

provider "aws" {
  region = var.region
}

variable "region" { default = "us-west-2" }
variable "project" { default = "projeto-nuvem" }
variable "instance_type" { default = "t3.medium" }
variable "ssh_cidr" { description = "IP publico da VM de trabalho, ex: 1.2.3.4/32" }

data "aws_availability_zones" "az" { state = "available" }

data "aws_ami" "ubuntu" {
  most_recent = true
  owners      = ["099720109477"]
  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*"]
  }
}

# ---------- Rede ----------
resource "aws_vpc" "main" {
  cidr_block           = "10.10.0.0/16"
  enable_dns_hostnames = true
  tags                 = { Name = "${var.project}-vpc" }
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.main.id
}

resource "aws_subnet" "public" {
  count                   = 2
  vpc_id                  = aws_vpc.main.id
  cidr_block              = cidrsubnet(aws_vpc.main.cidr_block, 8, count.index)
  availability_zone       = data.aws_availability_zones.az.names[count.index]
  map_public_ip_on_launch = true
  tags                    = { Name = "${var.project}-public-${count.index}" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
}

resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# ---------- Seguranca ----------
resource "aws_security_group" "cluster" {
  name   = "${var.project}-cluster"
  vpc_id = aws_vpc.main.id

  ingress {
    description = "trafego interno do cluster"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    self        = true
  }
  ingress {
    description = "SSH da VM de trabalho"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.ssh_cidr]
  }
  ingress {
    description = "API do Kubernetes da VM de trabalho"
    from_port   = 6443
    to_port     = 6443
    protocol    = "tcp"
    cidr_blocks = [var.ssh_cidr]
  }
  ingress {
    description = "HTTP"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description = "HTTPS (Traefik)"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# ---------- Mensageria ----------
resource "aws_sqs_queue" "dlq" {
  name = "${var.project}-eventos-dlq"
}

resource "aws_sqs_queue" "eventos" {
  name                       = "${var.project}-eventos"
  visibility_timeout_seconds = 60
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq.arn
    maxReceiveCount     = 5
  })
}

# ---------- Cluster k3s ----------
resource "aws_key_pair" "key" {
  key_name   = "${var.project}-key"
  public_key = file(pathexpand("~/.ssh/id_ed25519.pub"))
}

resource "random_password" "k3s" {
  length  = 32
  special = false
}

resource "aws_instance" "server" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.public[0].id
  vpc_security_group_ids = [aws_security_group.cluster.id]
  key_name               = aws_key_pair.key.key_name
  iam_instance_profile   = "LabInstanceProfile"
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 2
  }
  lifecycle {
    ignore_changes = [ami]
  }
  root_block_device {
    volume_size = 30
    volume_type = "gp3"
  }
  user_data = <<-EOT
    #!/bin/bash
    curl -sfL https://get.k3s.io | K3S_TOKEN=${random_password.k3s.result} sh -s - server --write-kubeconfig-mode 644
  EOT
  tags = { Name = "${var.project}-k3s-server" }
}

resource "aws_instance" "agent" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.public[1].id
  vpc_security_group_ids = [aws_security_group.cluster.id]
  key_name               = aws_key_pair.key.key_name
  iam_instance_profile   = "LabInstanceProfile"
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 2
  }
  lifecycle {
    ignore_changes = [ami]
  }
  root_block_device {
    volume_size = 30
    volume_type = "gp3"
  }
  user_data = <<-EOT
    #!/bin/bash
    curl -sfL https://get.k3s.io | K3S_URL=https://${aws_instance.server.private_ip}:6443 K3S_TOKEN=${random_password.k3s.result} sh -s - agent
  EOT
  tags = { Name = "${var.project}-k3s-agent" }
}

resource "aws_eip" "server" {
  instance = aws_instance.server.id
  domain   = "vpc"
}

output "server_public_ip" { value = aws_eip.server.public_ip }
output "agent_public_ip"  { value = aws_instance.agent.public_ip }
output "sqs_url"          { value = aws_sqs_queue.eventos.url }
