export default {
  async redirects() {
    return [{ source: '/old-posts/:id', destination: '/posts/:id', permanent: false }]
  },
}
