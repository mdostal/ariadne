// A self-signed certificate for 127.0.0.1, for tests only (crawl-unrouted-request-block: an https
// fixture crawled through the crawler's CONNECT tunnel). It protects nothing; never use it elsewhere.
// Generated with: openssl req -x509 -newkey rsa:2048 -nodes -days 36500 -subj "/CN=127.0.0.1"
//   -addext "subjectAltName=IP:127.0.0.1"
import { createServer, type Server } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { listen } from './server.ts';

export const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIC+zCCAeOgAwIBAgIUfsqkNwIX4wzfWxVPUwLvUOijAAkwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJMTI3LjAuMC4xMCAXDTI2MTEyMjA3NTg1MFoYDzIxMjYx
MDI5MDc1ODUwWjAUMRIwEAYDVQQDDAkxMjcuMC4wLjEwggEiMA0GCSqGSIb3DQEB
AQUAA4IBDwAwggEKAoIBAQCvStmcNl8VQYmX08TDdjsSgPQ3ncZOtQLzrPpvxeKe
2dnmoOUC4GToDbNsjFOfdtPEWDJxrjyUHHxDd6+U4nPPXSx0agwq9EUwpPza+t2t
SGwyLu4V3Oa14nvnnsz7PyBzzMdxpBD85+EsWI9HdAACDHCITE9zbBBzmNX84mBv
cPaOeJiThKjTq6bRB/z58wDfd8i14m3v7J8ELq1W8tvYZAenAJ9kWgTZK9RKwFyk
RtUgcxAmM7Xukcxno/UcIFSfFxS3x6byTGdPvMuiYthQfXZX2B+k6XGzHoOSruvv
fqeZT3vheL7LsXZ+kV37zeNgTozhiOqsGvZE+phHm/g5AgMBAAGjQzBBMB0GA1Ud
DgQWBBS7gRvDXmhzYXxENRVLXd+Wf1FNHzAPBgNVHRMBAf8EBTADAQH/MA8GA1Ud
EQQIMAaHBH8AAAEwDQYJKoZIhvcNAQELBQADggEBACq/2LxtpvHVWQOZn96XBfdi
7M42eOvFhtkBgd1HS9wnsQKrq6+wZxZTpyxc7Dqci2Z35rHgsxNC6gqjvhHHlQsn
Z8Wh450TkcIIa/hFI6xkV3OuKfLiDgBvXOP+Tm4zhYCWazD6z2oWOTMbZGNt8jTN
UBDeI4u6NNTvEc/FPot1mKWBtO9qz8EKXZv1dzCAUzMqPnVaaWW9OtxdhZDUZ5r1
r3JLVJsq+AsglBsadYH/npm8dDmtdalb7pC001Ujyvpyv5HubRyqNSZHXuGujMql
xtHHZaPcql+28FO7AxePSAA5ZqFtuer2yRPzto/nz4mYIM7uyLha/J28fhMZgBA=
-----END CERTIFICATE-----
`;

export const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQCvStmcNl8VQYmX
08TDdjsSgPQ3ncZOtQLzrPpvxeKe2dnmoOUC4GToDbNsjFOfdtPEWDJxrjyUHHxD
d6+U4nPPXSx0agwq9EUwpPza+t2tSGwyLu4V3Oa14nvnnsz7PyBzzMdxpBD85+Es
WI9HdAACDHCITE9zbBBzmNX84mBvcPaOeJiThKjTq6bRB/z58wDfd8i14m3v7J8E
Lq1W8tvYZAenAJ9kWgTZK9RKwFykRtUgcxAmM7Xukcxno/UcIFSfFxS3x6byTGdP
vMuiYthQfXZX2B+k6XGzHoOSruvvfqeZT3vheL7LsXZ+kV37zeNgTozhiOqsGvZE
+phHm/g5AgMBAAECggEADZFiQpXFdPm7qAV7h2g8A59OR+JtxQ3RtVbAPlfiG0rg
Hi/PShJgUm3XuMvWdSisv4KBdQx4IpFfNOxV/39/rfSXn53NufgU8EJKUrt0M8Nq
odUWwe51P8LQtbQ0SDDcrC8/iMDwPQMdtLcDcBO/JGlzablZClAPqJg93Uhlunpc
yZPOUEGkY2rrsVk1rVFoFcAaHXU2bCgGyDOD0cJTgBTKJ+e28+b3AT0FbQVoEF3X
aKAi6vCEm6yrXEP8dDZy7QSJtoW7n1sDi0UssXT0nfkcf/1gYPO+Oqw0ATPlP0+s
+ltkDu9d27/y48GY1l1vOD9bR8V/10yz0tbaLK+tWQKBgQDzZ+8ExmE22QJpPZ6h
vuSCQvx7qoFhNCrJ2fQPWWWSm4bfsMSxSuocSE9HV2HXLJ9D/foMz0pX63DbT0Hm
NtFORXLMH+PZwhFl2JA9YzYr1dqomzMsVPUr4aZVqYMpaOjkXUZdXoyR4MPaM9A/
T6fRcVOJ2q3+ZujZxwNGQa6QYwKBgQC4XLVjSHKCttXUoB4CLloFzaBq4CV4uuS1
StC8vo/yndiRiVV03UkA4Wei87KCnnwktXznuv+YaLzMLIBvttV6P4+OLwPBoIlz
4Cztdk083hGatcmA1myxj2dbSx1e+noXpYaXeukbgDfMN2r+cWzyMHT/GcqOxBMr
SPnK5aLhswKBgF0XjhHMcZfRjZuEhqwj3y92wSvm/U6Y7hh/NFm+fhuBQidBayjH
lxw0B6YoZHIwTcVqWH0Xtr5DfMlT2cdbhdeithIdzD4XfCHwntHrpOdFBjjgCsVU
xOQAjGZMy65FwnS8u9Gv/KE6To2grW/ZXjy7VBDwQwV+hGXuOHFhY4szAoGAAV62
/ljgePYw2paiAnQjuR1RDtpBjQcegfZfXLexzCS+Ij66AtdOHpKOOZjD/9J7q64p
knNCSPimRoIiJjJenbzxLSZOSdcOjmzhCJazdjtUOCkXqTxurFcbdoM1YapM0/Yn
7OI97zVhtMPIqMFhBN+1Ttv7NFpiphSxvn88WZ8CgYAiTJ43HInW7kGvc2Tm4LAi
KhPD02/3BOy7Z2+HE4ZB0JFtEvu9/IaGvTtrzeUnhmO/hFX1P6Nu7QN/L+dur441
VQPfxZ4gQPh9vv5qK5rlhj0zTuBwGgH687wozLQwoLHn4YznucV1j/tXGnGT8ShS
FqSKF87Vk9Vtu2s4fXCtlQ==
-----END PRIVATE KEY-----
`;

/** An https listener on 127.0.0.1 with the test certificate. Returns its base URL (trailing slash). */
export async function startHttps(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ url: string; server: Server }> {
  const server = createServer({ cert: TEST_CERT, key: TEST_KEY }, handler);
  const url = (await listen(server)).replace(/^http:/, 'https:');
  return { url, server };
}
